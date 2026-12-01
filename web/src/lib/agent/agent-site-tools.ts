import type { NavigateFunction } from "react-router-dom";

import i18n from "@/i18n";
import { nanoid } from "nanoid";
import { createDefaultTemplates, usePromptTemplateStore } from "@/stores/use-prompt-template-store";
import { useMcpStore } from "@/stores/use-mcp-store";
import { CanvasNodeType } from "@/types/canvas";
import type { CanvasAgentOp } from "@/lib/canvas/canvas-agent-ops";
import { uploadImage } from "@/services/image-storage";

import type { CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";
import type { CanvasGenerationTask } from "@/lib/canvas/canvas-generation-runs";

import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAssetStore } from "@/stores/use-asset-store";

// Execute site-level Agent tools in the browser, including canvas lists, workbench generation, prompt search, and asset operations.
// Their data lives locally in the browser through localforage and Zustand, so this module accesses the relevant stores directly.

export const SITE_TOOL_NAMES = ["canvas_list_projects", "generation_get_status", "prompts_search", "assets_list", "assets_add"] as const;

export type SiteToolName = (typeof SITE_TOOL_NAMES)[number];

export function isSiteTool(name: string): name is SiteToolName {
    return (SITE_TOOL_NAMES as readonly string[]).includes(name);
}

function siteText(key: string, options?: Record<string, unknown>) {
    return i18n.t(`agent.siteTools.${key}`, options);
}

export const SITE_TOOL_LABELS: Record<SiteToolName, string> = {
    get canvas_list_projects() {
        return siteText("canvasList");
    },
    get generation_get_status() {
        return siteText("generationStatus");
    },
    get prompts_search() {
        return siteText("promptSearch");
    },
    get assets_list() {
        return siteText("assetList");
    },
    get assets_add() {
        return siteText("assetAdd");
    },
};

type SiteToolInput = Record<string, unknown>;
type SiteToolContext = {
    canvasSnapshot?: CanvasAgentSnapshot | null;
    getCanvasSnapshot?: () => CanvasAgentSnapshot | null;
    getGenerationTask?: (nodeId: string) => CanvasGenerationTask | undefined;
};
type GenerationStatus = "idle" | CanvasGenerationTask["status"];
type GenerationStatusItem = {
    id: string;
    source: "canvas";
    status: GenerationStatus;
    kind?: string;
    title?: string;
    prompt?: string;
    projectId?: string;
    createdAt?: string;
    updatedAt?: string;
    successCount?: number;
    failCount?: number;
    error?: string;
};
export type GenerationTasksResult = {
    total: number;
    summary: Record<GenerationStatus, number>;
    tasks: GenerationStatusItem[];
    waited?: boolean;
    timedOut?: boolean;
};

export async function runSiteTool(name: SiteToolName, input: SiteToolInput, _navigate: NavigateFunction, context: SiteToolContext = {}): Promise<unknown> {
    switch (name) {
        case "canvas_list_projects":
            return listCanvasProjects(input);
        case "generation_get_status":
            return getGenerationStatus(input, context);
        case "prompts_search":
            return searchPrompts(input);
        case "assets_list":
            return listAssets(input);
        case "assets_add":
            return addAsset(input, context);
        default:
            throw new Error(siteText("unknownTool", { name }));
    }
}

function collectGenerationTasks(input: SiteToolInput, canvasSnapshot?: CanvasAgentSnapshot | null, getGenerationTask?: SiteToolContext["getGenerationTask"]) {
    const nodeIds = new Set(Array.isArray(input.nodeIds) ? input.nodeIds.filter((id): id is string => typeof id === "string") : []);
    const tasks: GenerationStatusItem[] = [];

    if (canvasSnapshot) {
        canvasSnapshot.nodes.forEach((node) => {
            const tracked = getGenerationTask?.(node.id);
            const status = tracked?.status ?? normalizeCanvasGenerationStatus(node.metadata?.status);
            if (!status || (nodeIds.size && !nodeIds.has(node.id))) return;
            const metadata = node.metadata || {};
            if (!tracked && !nodeIds.size && node.type !== "config" && status !== "running" && status !== "failed" && !metadata.generationMode && !metadata.generationType && !metadata.model) return;
            tasks.push({
                id: node.id,
                source: "canvas",
                status,
                kind: tracked?.kind || metadata.generationMode || node.type,
                title: node.title,
                prompt: compactPrompt(tracked?.prompt ?? (metadata.prompt || metadata.composerContent)),
                projectId: canvasSnapshot.projectId,
                error: tracked?.error ?? (status === "failed" ? metadata.errorDetails : undefined),
            });
        });
    }

    tasks.sort((a, b) => generationStatusOrder(a.status) - generationStatusOrder(b.status) || (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    const summary: Record<GenerationStatus, number> = { idle: 0, queued: 0, running: 0, succeeded: 0, failed: 0 };
    tasks.forEach((task) => {
        summary[task.status] += 1;
    });
    return { total: tasks.length, summary, tasks };
}

async function getGenerationStatus(input: SiteToolInput, context: SiteToolContext = {}) {
    const getSnapshot = () => (context.getCanvasSnapshot ? context.getCanvasSnapshot() : context.canvasSnapshot);
    const collect = () => collectGenerationTasks(input, getSnapshot(), context.getGenerationTask);
    const limit = Math.max(1, Math.min(100, Math.floor(Number(input.limit)) || 20));
    const page = (result: GenerationTasksResult) => ({ ...result, tasks: result.tasks.slice(0, limit) });
    const initial = collect();

    if (!input.wait) return page(initial);

    const taskId = typeof input.taskId === "string" ? input.taskId.trim() : "";
    const targetNodeIds = Array.isArray(input.nodeIds) ? input.nodeIds.filter((id): id is string => typeof id === "string") : [];
    const timeoutSeconds = Math.max(1, Math.min(60, Math.floor(Number(input.timeoutSeconds)) || 15));
    const deadline = Date.now() + timeoutSeconds * 1000;

    const isFinished = (result: GenerationTasksResult) => {
        if (taskId) {
            const target = result.tasks.find((task) => task.id === taskId);
            return target ? target.status === "succeeded" || target.status === "failed" : false;
        }
        if (targetNodeIds.length > 0) {
            const completed = new Set(result.tasks.filter(({ status }) => status === "succeeded" || status === "failed").map(({ id }) => id));
            return targetNodeIds.every((id) => completed.has(id));
        }
        return result.summary.running === 0 && result.summary.queued === 0;
    };

    if (isFinished(initial)) {
        return { ...page(initial), waited: true, timedOut: false };
    }

    let lastResult = initial;
    while (Date.now() < deadline) {
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 500);
        await promise;
        lastResult = collect();
        if (isFinished(lastResult)) {
            return { ...page(lastResult), waited: true, timedOut: false };
        }
    }

    return { ...page(lastResult), waited: true, timedOut: true };
}

function generationStatusOrder(status: GenerationStatus) {
    return status === "running" ? 0 : status === "queued" ? 1 : 2;
}

function normalizeCanvasGenerationStatus(status: unknown): GenerationStatus | null {
    if (status === "idle") return "idle";
    if (status === "loading") return "running";
    if (status === "success") return "succeeded";
    if (status === "error") return "failed";
    return null;
}

function compactPrompt(prompt: unknown) {
    const value = typeof prompt === "string" ? prompt.trim() : "";
    return value ? `${value.slice(0, 200)}${value.length > 200 ? "..." : ""}` : undefined;
}

function listCanvasProjects(input: SiteToolInput) {
    const { projects, hydrated } = useCanvasStore.getState();
    if (!hydrated) throw new Error(siteText("canvasLoading"));
    const keyword = String(input.keyword || "")
        .trim()
        .toLowerCase();
    const filtered = keyword ? projects.filter((project) => project.title.toLowerCase().includes(keyword)) : projects;
    const { page, pageSize, start, end } = paginate(input, filtered.length, 20);
    const items = filtered.slice(start, end).map((project) => ({
        id: project.id,
        title: project.title,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        nodeCount: project.nodes.length,
        connectionCount: project.connections.length,
    }));
    return { total: filtered.length, page, pageSize, items, hint: siteText("canvasHint") };
}

async function searchPrompts(input: SiteToolInput) {
    const storeTemplates = usePromptTemplateStore.getState().templates;
    const allTemplates = storeTemplates && storeTemplates.length > 0 ? storeTemplates : createDefaultTemplates();
    const keyword = String(input.keyword || "")
        .trim()
        .toLowerCase();
    const typeFilter = String(input.type || input.category || "")
        .trim()
        .toLowerCase();
    const targetTags = Array.isArray(input.tags) ? input.tags.filter((tag): tag is string => typeof tag === "string") : [];

    const filtered = allTemplates.filter((tpl) => {
        if (typeFilter && typeFilter !== "all" && tpl.type !== typeFilter) return false;
        if (targetTags.length > 0) {
            const hasTag = targetTags.some((tag) => tpl.tags?.some((t) => t.toLowerCase() === tag.toLowerCase()));
            if (!hasTag) return false;
        }
        if (!keyword) return true;
        return tpl.title.toLowerCase().includes(keyword) || tpl.prompt.toLowerCase().includes(keyword) || Boolean(tpl.tags?.some((tag) => tag.toLowerCase().includes(keyword)));
    });

    const { page, pageSize, start, end } = paginate(input, filtered.length, 20);
    const items = filtered.slice(start, end).map((tpl) => ({
        id: tpl.id,
        type: tpl.type,
        title: tpl.title,
        prompt: tpl.prompt,
        tags: tpl.tags || [],
    }));

    let createdNode: { id: string; type: string; title: string; prompt: string; position: { x: number; y: number } } | null = null;
    let nodeCreationError: string | undefined;

    const shouldCreateNode = Boolean(input.createNode || input.templateId);
    if (shouldCreateNode) {
        const targetTemplate = (typeof input.templateId === "string" && input.templateId ? allTemplates.find((t) => t.id === input.templateId) : null) || filtered[0];
        if (targetTemplate) {
            const canvasContext = useMcpStore.getState().canvasContext;
            if (!canvasContext) {
                nodeCreationError = "[NO_CANVAS] 当前未打开画布工程，无法直接创建节点，请先在浏览器打开画布工程";
            } else {
                const targetType = input.targetType === "video" || input.targetType === "image" ? (input.targetType === "video" ? CanvasNodeType.Video : CanvasNodeType.Image) : targetTemplate.type === "video" ? CanvasNodeType.Video : CanvasNodeType.Image;
                const viewport = canvasContext.snapshot.viewport;
                const winW = typeof window !== "undefined" ? window.innerWidth : 1200;
                const winH = typeof window !== "undefined" ? window.innerHeight : 800;
                const posX = Math.round((winW / 2 - viewport.x) / (viewport.k || 1));
                const posY = Math.round((winH / 2 - viewport.y) / (viewport.k || 1));
                const nodeId = `${targetType}-${nanoid(6)}`;

                const op: CanvasAgentOp = {
                    type: "add_node",
                    id: nodeId,
                    nodeType: targetType,
                    title: targetTemplate.title,
                    position: { x: posX, y: posY },
                    metadata: {
                        prompt: targetTemplate.prompt,
                        composerContent: targetTemplate.prompt,
                    },
                };
                canvasContext.applyOps([op]);
                createdNode = {
                    id: nodeId,
                    type: targetType,
                    title: targetTemplate.title,
                    prompt: targetTemplate.prompt,
                    position: { x: posX, y: posY },
                };
            }
        } else {
            nodeCreationError = "未找到符合条件的提示词模板";
        }
    }

    return {
        total: filtered.length,
        page,
        pageSize,
        items,
        ...(createdNode ? { createdNode } : {}),
        ...(nodeCreationError ? { error: nodeCreationError } : {}),
    };
}

function listAssets(input: SiteToolInput) {
    const { assets, hydrated, hydrationError } = useAssetStore.getState();
    if (hydrationError) throw new Error(i18n.t("assets.storageLoadFailed"));
    if (!hydrated) throw new Error(siteText("assetsLoading"));
    const kind = input.kind === "text" || input.kind === "image" || input.kind === "video" ? input.kind : "all";
    const keyword = String(input.keyword || "")
        .trim()
        .toLowerCase();
    const filtered = assets.filter((asset) => {
        if (kind !== "all" && asset.kind !== kind) return false;
        if (!keyword) return true;
        return [asset.title, asset.note, asset.source, ...asset.tags].filter(Boolean).join(" ").toLowerCase().includes(keyword);
    });
    const { page, pageSize, start, end } = paginate(input, filtered.length, 20);
    const items = filtered.slice(start, end).map((asset) => ({
        id: asset.id,
        kind: asset.kind,
        title: asset.title,
        tags: asset.tags,
        source: asset.source,
        note: asset.note,
        createdAt: asset.createdAt,
        updatedAt: asset.updatedAt,
        coverUrl: asset.coverUrl || undefined,
        content: asset.kind === "text" ? asset.data.content : undefined,
    }));
    return { total: filtered.length, page, pageSize, items };
}

async function addAsset(input: SiteToolInput, context: SiteToolContext = {}) {
    const store = useAssetStore.getState();
    if (store.hydrationError) throw new Error(i18n.t("assets.storageLoadFailed"));
    if (!store.hydrated) throw new Error(siteText("assetsLoading"));
    const tags = Array.isArray(input.tags) ? input.tags.filter((tag): tag is string => typeof tag === "string") : [];
    const source = typeof input.source === "string" ? input.source : "Agent";
    const note = typeof input.note === "string" ? input.note : undefined;

    // 1. 支持直接通过 nodeId 一键沉淀画布节点成果
    if (typeof input.nodeId === "string" && input.nodeId.trim()) {
        const targetNodeId = input.nodeId.trim();
        const snapshot = context.getCanvasSnapshot ? context.getCanvasSnapshot() : context.canvasSnapshot;
        const node = snapshot?.nodes.find((item) => item.id === targetNodeId);
        if (!node) {
            throw new Error(`Node not found: ${targetNodeId}`);
        }
        const title = String(input.title || "").trim() || node.title || (typeof node.metadata?.prompt === "string" ? node.metadata.prompt.slice(0, 24) : "") || "Canvas Asset";

        if (node.type === "text") {
            const content = (typeof node.metadata?.content === "string" ? node.metadata.content : typeof node.metadata?.prompt === "string" ? node.metadata.prompt : "").trim();
            if (!content) throw new Error(siteText("textContentRequired"));
            const id = store.addAsset({ kind: "text", title, coverUrl: "", tags, source, note, data: { content }, metadata: { source: "canvas", nodeId: node.id } });
            return { ok: true, id, kind: "text", nodeId: node.id, title };
        }

        if (node.type === "video") {
            const content = typeof node.metadata?.content === "string" ? node.metadata.content : "";
            if (!content) throw new Error("No video content in this node to save");
            const storageKey = typeof node.metadata?.storageKey === "string" ? node.metadata.storageKey : undefined;
            const id = store.addAsset({
                kind: "video",
                title,
                coverUrl: "",
                tags,
                source,
                note,
                data: { url: content, storageKey, width: node.width || 0, height: node.height || 0, bytes: Number(node.metadata?.bytes) || 0, mimeType: (node.metadata?.mimeType as string) || "video/mp4" },
                metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt as string | undefined },
            });
            return { ok: true, id, kind: "video", nodeId: node.id, title };
        }

        const content = typeof node.metadata?.content === "string" ? node.metadata.content : "";
        if (!content) throw new Error("No image content in this node to save");
        const storageKey = typeof node.metadata?.storageKey === "string" ? node.metadata.storageKey : undefined;
        const dataUrl = storageKey ? "" : content;
        const id = store.addAsset({
            kind: "image",
            title,
            coverUrl: content,
            tags,
            source,
            note,
            data: {
                dataUrl,
                storageKey,
                width: Number(node.metadata?.naturalWidth) || node.width || 0,
                height: Number(node.metadata?.naturalHeight) || node.height || 0,
                bytes: Number(node.metadata?.bytes) || (dataUrl ? dataUrl.length : 0),
                mimeType: (node.metadata?.mimeType as string) || "image/png",
            },
            metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt as string | undefined },
        });
        return { ok: true, id, kind: "image", nodeId: node.id, title };
    }

    // 2. 原有的普通传参添加逻辑
    const kind = input.kind;
    const title = String(input.title || "").trim();
    if (!title) throw new Error(siteText("assetTitleRequired"));
    if (kind === "text") {
        const content = String(input.content || "").trim();
        if (!content) throw new Error(siteText("textContentRequired"));
        const id = store.addAsset({ kind: "text", title, coverUrl: "", tags, source, note, data: { content } });
        return { ok: true, id, kind: "text" };
    }
    if (kind === "image") {
        const imageUrl = String(input.imageUrl || "").trim();
        if (!imageUrl) throw new Error(siteText("imageUrlRequired"));
        try {
            const stored = await uploadImage(imageUrl);
            const id = store.addAsset({
                kind: "image",
                title,
                coverUrl: stored.url,
                tags,
                source,
                note,
                data: { dataUrl: stored.url, storageKey: stored.storageKey, width: stored.width, height: stored.height, bytes: stored.bytes, mimeType: stored.mimeType },
            });
            return { ok: true, id, kind: "image" };
        } catch {
            throw new Error(siteText("imageReadFailed"));
        }
    }
    throw new Error(siteText("assetKindUnsupported"));
}

function paginate(input: SiteToolInput, total: number, defaultSize: number) {
    const pageSize = Math.max(1, Math.min(100, Math.floor(Number(input.pageSize)) || defaultSize));
    const maxPage = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(maxPage, Math.max(1, Math.floor(Number(input.page)) || 1));
    const start = (page - 1) * pageSize;
    return { page, pageSize, start, end: start + pageSize };
}
