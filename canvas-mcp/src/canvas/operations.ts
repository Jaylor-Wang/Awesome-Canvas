import crypto from "node:crypto";

import type { ToolName } from "./schemas.js";
import { nextCanvasX } from "./tools.js";
import type { CanvasNode, CanvasNodeType, CanvasSnapshot } from "./types.js";

export type CanvasToolRequest = { name: "canvas_apply_ops"; input: Record<string, unknown> };

/** 将上层画布工具调用转换为前端可执行的批量操作。 */
export function buildCanvasToolRequest(name: ToolName, input: Record<string, unknown>, state: CanvasSnapshot | null): CanvasToolRequest {
    if (name === "canvas_apply_ops") return { name, input };
    if (name === "canvas_create_node") {
        const data = input as { nodeType: CanvasNodeType; title?: string; x?: number; y?: number; width?: number; height?: number; anchorNodeId?: string; placement?: "right" | "bottom" | "auto"; metadata?: Record<string, unknown> };
        const coords = (data.x !== undefined && data.y !== undefined)
            ? { x: Number(data.x), y: Number(data.y) }
            : resolveAnchorPlacement(state, data.anchorNodeId, data.placement, data.width ?? 320, data.height ?? 200);
        return applyOps([{ type: "add_node", nodeType: data.nodeType, title: data.title, position: coords, width: data.width, height: data.height, metadata: data.metadata }]);
    }
    if (name === "canvas_create_text_node") {
        const data = input as { text?: string; x?: number; y?: number; title?: string; width?: number; height?: number; anchorNodeId?: string; placement?: "right" | "bottom" | "auto" };
        const coords = (data.x !== undefined && data.y !== undefined)
            ? { x: Number(data.x), y: Number(data.y) }
            : resolveAnchorPlacement(state, data.anchorNodeId, data.placement, data.width ?? 340, data.height ?? 240);
        return applyOps([textNodeOp(data, coords.x, coords.y)]);
    }
    if (name === "canvas_create_text_nodes") {
        const data = input as { items: Array<{ text: string; title?: string; x?: number; y?: number; width?: number; height?: number }>; x?: number; y?: number; gap?: number; direction?: "row" | "column" };
        const x = Number(data.x ?? nextCanvasX(state));
        const y = Number(data.y ?? 0);
        const gap = Number(data.gap ?? 40);
        return applyOps(data.items.map((item, index) => textNodeOp(item, item.x ?? (data.direction === "row" ? x + index * (340 + gap) : x), item.y ?? (data.direction === "row" ? y : y + index * (240 + gap)))));
    }
    if (name === "canvas_create_image_prompt_flow") return applyOps(generationFlowOps({ ...input, mode: "image" }, state));
    if (name === "canvas_create_config_node") {
        const data = input as { prompt?: string; mode?: unknown; title?: string; x?: number; y?: number; anchorNodeId?: string; placement?: "right" | "bottom" | "auto"; autoRun?: boolean };
        const coords = (data.x !== undefined && data.y !== undefined)
            ? { x: Number(data.x), y: Number(data.y) }
            : resolveAnchorPlacement(state, data.anchorNodeId, data.placement, 340, 240);
        const configId = `config-${crypto.randomUUID()}`;
        const mode = generationMode(data.mode);
        const prompt = String(data.prompt || "");
        return applyOps([configNodeOp(configId, input, coords.x, coords.y), ...(data.autoRun ? [runGenerationOp(configId, mode, prompt)] : [])]);
    }
    if (name === "canvas_create_generation_flow") return applyOps(generationFlowOps(input, state));
    if (name === "canvas_generate_text" || name === "canvas_generate_image" || name === "canvas_generate_video" || name === "canvas_generate_audio") {
        return applyOps(generationFlowOps({ ...input, mode: name.replace("canvas_generate_", ""), autoRun: true }, state));
    }
    if (name === "canvas_update_node") {
        const data = input as { id: string; patch?: Record<string, unknown>; metadata?: Record<string, unknown> };
        return applyOps([{ type: "update_node", id: data.id, patch: data.patch, metadata: data.metadata }]);
    }
    if (name === "canvas_update_node_text") {
        const data = input as { id: string; text: string; title?: string };
        return applyOps([{ type: "update_node", id: data.id, patch: { ...(data.title ? { title: data.title } : {}) }, metadata: { content: data.text, status: "success" } }]);
    }
    if (name === "canvas_move_nodes") {
        const data = input as { items: Array<{ id: string; x?: number; y?: number; dx?: number; dy?: number }> };
        return applyOps(data.items.map((item) => {
            const current = findNode(state, item.id);
            return { type: "update_node", id: item.id, patch: { position: { x: item.x ?? ((current?.position.x || 0) + (item.dx || 0)), y: item.y ?? ((current?.position.y || 0) + (item.dy || 0)) } } };
        }));
    }
    if (name === "canvas_resize_node") {
        const data = input as { id: string; width: number; height: number; freeResize?: boolean };
        return applyOps([{ type: "update_node", id: data.id, patch: { width: data.width, height: data.height }, metadata: data.freeResize === undefined ? undefined : { freeResize: data.freeResize } }]);
    }
    if (name === "canvas_delete_nodes") return applyOps([{ type: "delete_node", ids: (input as { ids: string[] }).ids }]);
    if (name === "canvas_connect_nodes") {
        const data = input as { connections: Array<{ fromNodeId: string; toNodeId: string; metadata?: Record<string, unknown> }> };
        return applyOps(data.connections.map((connection) => ({ type: "connect_nodes", ...connection })));
    }
    if (name === "canvas_select_nodes") return applyOps([{ type: "select_nodes", ids: (input as { ids: string[] }).ids }]);
    if (name === "canvas_set_viewport") return applyOps([{ type: "set_viewport", viewport: (input as { viewport: unknown }).viewport }]);
    if (name === "canvas_run_generation") {
        const data = input as { nodeId: string; mode?: string; prompt?: string };
        return applyOps([runGenerationOp(data.nodeId, generationMode(data.mode), data.prompt)]);
    }
    throw new Error(`未知工具：${name}`);
}


/** 创建统一的批量画布操作请求。 */
function applyOps(ops: unknown[]): CanvasToolRequest {
    return { name: "canvas_apply_ops", input: { ops } };
}

/** 创建文本节点操作。 */
function textNodeOp(input: { id?: string; text?: string; title?: string; width?: number; height?: number }, x: number, y: number) {
    return { type: "add_node", id: input.id, nodeType: "text", title: input.title, position: { x, y }, width: input.width, height: input.height, metadata: { content: input.text || "", status: "success", fontSize: 14 } };
}

/** 创建生成配置节点操作。 */
function configNodeOp(id: string, input: Record<string, unknown>, x: number, y: number) {
    const mode = generationMode(input.mode);
    const prompt = String(input.prompt || "");
    return {
        type: "add_node",
        id,
        nodeType: "config",
        title: String(input.title || generationTitle(mode)),
        position: { x, y },
        width: typeof input.width === "number" ? input.width : undefined,
        height: typeof input.height === "number" ? input.height : undefined,
        metadata: cleanRecord({
            generationMode: mode,
            composerContent: prompt,
            prompt,
            status: "idle",
            model: input.model,
            size: input.size,
            quality: input.quality,
            count: input.count,
            seconds: input.seconds,
            vquality: input.vquality,
            generateAudio: input.generateAudio,
            watermark: input.watermark,
            videoMode: input.videoMode,
            audioVoice: input.audioVoice,
            audioFormat: input.audioFormat,
            audioSpeed: input.audioSpeed,
            audioInstructions: input.audioInstructions,
        }),
    };
}

/** 根据锚点基准节点与排版方向推导新节点初始坐标。 */
function resolveAnchorPlacement(
    state: CanvasSnapshot | null,
    anchorNodeId?: string,
    placement?: "right" | "bottom" | "auto",
    defaultWidth = 320,
    defaultHeight = 200,
    gap = 40,
): { x: number; y: number } {
    if (!anchorNodeId) {
        return { x: nextCanvasX(state), y: 0 };
    }
    const anchor = findNode(state, anchorNodeId);
    if (!anchor) {
        return { x: nextCanvasX(state), y: 0 };
    }
    const effectivePlacement = placement || "right";
    if (effectivePlacement === "bottom") {
        return {
            x: anchor.position.x,
            y: anchor.position.y + anchor.height + gap,
        };
    }
    if (effectivePlacement === "auto") {
        const rightOccupied = (state?.nodes || []).some((n) =>
            n.id !== anchor.id &&
            Math.abs(n.position.y - anchor.position.y) < anchor.height &&
            n.position.x >= anchor.position.x + anchor.width &&
            n.position.x < anchor.position.x + anchor.width + defaultWidth + gap * 2
        );
        if (!rightOccupied) {
            return {
                x: anchor.position.x + anchor.width + gap,
                y: anchor.position.y,
            };
        }
        return {
            x: anchor.position.x,
            y: anchor.position.y + anchor.height + gap + (defaultHeight > 0 ? 0 : 0),
        };
    }
    return {
        x: anchor.position.x + anchor.width + gap,
        y: anchor.position.y,
    };
}

/** 多模态参考节点规整结构。 */
type NormalizedReference = {
    nodeId: string;
    role: "general" | "character" | "style" | "first_frame" | "last_frame";
};

const REFERENCE_ROLE_ORDER: Record<NormalizedReference["role"], number> = {
    first_frame: 0,
    last_frame: 1,
    character: 2,
    style: 3,
    general: 4,
};

/** 创建包含提示词、配置节点和多模态角色连线的生成流程。 */
function generationFlowOps(input: Record<string, unknown>, state: CanvasSnapshot | null) {
    const mode = generationMode(input.mode);
    const prompt = String(input.prompt || "");
    const promptNodeId = typeof input.promptNodeId === "string" && input.promptNodeId.trim() ? input.promptNodeId.trim() : undefined;
    const existingPromptNode = promptNodeId ? findNode(state, promptNodeId) : undefined;
    const effectivePromptId = promptNodeId || `text-${crypto.randomUUID()}`;
    const shouldCreateTextNode = !promptNodeId;

    // 解析锚点排版坐标
    const anchorNodeId = typeof input.anchorNodeId === "string" && input.anchorNodeId.trim() ? input.anchorNodeId.trim() : undefined;
    const placement = input.placement as "right" | "bottom" | "auto" | undefined;
    const defaultCoords = anchorNodeId
        ? resolveAnchorPlacement(state, anchorNodeId, placement, 340, 240, 60)
        : { x: existingPromptNode ? existingPromptNode.position.x : nextCanvasX(state), y: existingPromptNode ? existingPromptNode.position.y : 0 };

    const x = Number(input.x ?? defaultCoords.x);
    const y = Number(input.y ?? defaultCoords.y);
    const configX = promptNodeId && existingPromptNode ? existingPromptNode.position.x + existingPromptNode.width + 60 : x + 420;
    const configId = `config-${crypto.randomUUID()}`;

    // 规整多模态引用（兼顾 references 角色对象与向后兼容 referenceNodeIds 数组）
    const refMap = new Map<string, NormalizedReference>();
    if (Array.isArray(input.references)) {
        for (const item of input.references as Array<{ nodeId?: string; role?: string }>) {
            if (item && typeof item.nodeId === "string" && item.nodeId.trim()) {
                const id = item.nodeId.trim();
                const role = (item.role || "general") as NormalizedReference["role"];
                refMap.set(id, { nodeId: id, role });
            }
        }
    }
    if (Array.isArray(input.referenceNodeIds)) {
        for (const id of input.referenceNodeIds) {
            if (typeof id === "string" && id.trim() && !refMap.has(id.trim())) {
                refMap.set(id.trim(), { nodeId: id.trim(), role: "general" });
            }
        }
    }
    // Stable role ordering ensures first_frame precedes last_frame even when supplied in reverse order.
    const normalizedRefs = Array.from(refMap.values()).sort((a, b) => REFERENCE_ROLE_ORDER[a.role] - REFERENCE_ROLE_ORDER[b.role]);
    const referenceNodeIds = normalizedRefs.map((r) => r.nodeId);
    const hasExplicitFrameRoles = normalizedRefs.some((r) => r.role === "first_frame" || r.role === "last_frame");
    const effectiveVideoMode = input.videoMode ?? (mode === "video" && hasExplicitFrameRoles ? "frames" : undefined);

    // 当提示词仅 @-mention 了引用的节点时，直接复用它们，不重复创建纯引用占位文本节点
    const mentionedIds = [...prompt.matchAll(/@\[node:([\w-]+)\]/g)].map((match) => match[1]).filter((id): id is string => typeof id === "string");
    const reuseReferences = !promptNodeId && referenceNodeIds.length > 0 && mentionedIds.length > 0
        && mentionedIds.every((id) => referenceNodeIds.includes(id))
        && prompt.replace(/@\[node:[\w-]+\]/g, "").trim() === "";

    const tokens = reuseReferences
        ? referenceNodeIds.map((id) => `@[node:${id}]`)
        : [`@[node:${effectivePromptId}]`, ...referenceNodeIds.map((id) => `@[node:${id}]`)];

    return [
        ...(shouldCreateTextNode && !reuseReferences ? [textNodeOp({ id: effectivePromptId, text: prompt, title: String(input.title || "提示词") }, x, y)] : []),
        configNodeOp(configId, { ...input, videoMode: effectiveVideoMode, prompt: tokens.join("\n") }, configX, y),
        ...(reuseReferences ? [] : [{ type: "connect_nodes", fromNodeId: effectivePromptId, toNodeId: configId }]),
        ...normalizedRefs.map((ref) => ({
            type: "connect_nodes",
            fromNodeId: ref.nodeId,
            toNodeId: configId,
            ...(ref.role && ref.role !== "general" ? { metadata: { role: ref.role } } : {}),
        })),
        { type: "select_nodes", ids: [configId] },
        ...(input.autoRun ? [runGenerationOp(configId, mode, tokens.join("\n"))] : []),
    ];
}

/** 创建触发节点生成的画布操作。 */
function runGenerationOp(nodeId: string, mode: "text" | "image" | "video" | "audio", prompt?: string) {
    return { type: "run_generation", nodeId, mode, prompt };
}

/** 将未知生成模式归一为画布支持的模式。 */
function generationMode(value: unknown): "text" | "image" | "video" | "audio" {
    return value === "text" || value === "video" || value === "audio" ? value : "image";
}

/** 获取生成模式对应的默认节点标题。 */
function generationTitle(mode: "text" | "image" | "video" | "audio") {
    if (mode === "text") return "文本生成";
    if (mode === "video") return "视频生成";
    if (mode === "audio") return "音频生成";
    return "图片生成";
}

/** 按节点 ID 查找当前画布节点。 */
function findNode(state: CanvasSnapshot | null, id: string): CanvasNode | undefined {
    return (state?.nodes || []).find((node) => node.id === id);
}

/** 移除对象中未设置的生成参数。 */
function cleanRecord(value: Record<string, unknown>) {
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== ""));
}
