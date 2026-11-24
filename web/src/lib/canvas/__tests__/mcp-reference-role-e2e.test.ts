import axios from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildNodeGenerationContext } from "@/components/canvas/canvas-node-generation";
import { applyCanvasAgentOps, type CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";
import { readFileAsDataUrl } from "@/lib/image-utils";
import { createVideoGenerationTask, resolveVideoFrameImages, resolveVideoMode } from "@/services/api/video";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

vi.mock("axios", () => ({
    default: {
        post: vi.fn(),
        get: vi.fn(),
        isCancel: vi.fn(() => false),
    },
}));

const START_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8m4AAAAASUVORK5CYII=";
const END_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function makeBaseConfig(overrides: Partial<AiConfig> = {}): AiConfig {
    const apiFormat = overrides.apiFormat || "openai";
    const model = overrides.model || "sora-2";
    return {
        ...defaultConfig,
        apiFormat,
        baseUrl: "https://api.example.com/v1",
        apiKey: "test-key",
        model,
        videoModel: model,
        size: "1280x720",
        videoSeconds: "5",
        vquality: "720p",
        videoGenerateAudio: "false",
        videoWatermark: "false",
        videoMode: "frames",
        channels: [
            {
                id: "ch-test",
                name: "Test Channel",
                baseUrl: "https://api.example.com/v1",
                apiKey: "test-key",
                apiFormat,
                models: [{ name: model, capability: "video" }],
            },
        ],
        ...overrides,
    };
}

describe("MCP reference role propagation end-to-end", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("preserves connection roles through applyCanvasAgentOps -> buildNodeGenerationContext -> OpenAI & Gemini video requests even when last_frame is mentioned first", async () => {
        const emptySnapshot: CanvasAgentSnapshot = {
            projectId: "proj-roles",
            title: "Video Flow",
            nodes: [
                {
                    id: "img-start",
                    type: CanvasNodeType.Image,
                    title: "Start Frame",
                    position: { x: 0, y: 0 },
                    width: 240,
                    height: 180,
                    metadata: { content: START_PNG, mimeType: "image/png", status: "success" },
                },
                {
                    id: "img-end",
                    type: CanvasNodeType.Image,
                    title: "End Frame",
                    position: { x: 0, y: 240 },
                    width: 240,
                    height: 180,
                    metadata: { content: END_PNG, mimeType: "image/png", status: "success" },
                },
            ],
            connections: [],
            selectedNodeIds: [],
            viewport: { x: 0, y: 0, k: 1 },
        };

        // Intentionally supply last_frame BEFORE first_frame in both prompt tokens and connect_nodes ops.
        const composerPrompt = "Smooth transition between @[node:img-end] and @[node:img-start]";
        const applied = applyCanvasAgentOps(emptySnapshot, [
            {
                type: "add_node",
                id: "cfg-video",
                nodeType: CanvasNodeType.Config,
                title: "Video Config",
                position: { x: 400, y: 100 },
                metadata: {
                    generationMode: "video",
                    videoMode: "frames",
                    composerContent: composerPrompt,
                    prompt: composerPrompt,
                },
            },
            {
                type: "connect_nodes",
                fromNodeId: "img-end",
                toNodeId: "cfg-video",
                metadata: { role: "last_frame" },
            },
            {
                type: "connect_nodes",
                fromNodeId: "img-start",
                toNodeId: "cfg-video",
                metadata: { role: "first_frame" },
            },
        ]);

        // 1. Browser executor retains connection role metadata.
        expect(applied.connections.find((c) => c.fromNodeId === "img-start")?.metadata?.role).toBe("first_frame");
        expect(applied.connections.find((c) => c.fromNodeId === "img-end")?.metadata?.role).toBe("last_frame");

        // 2. Generation context orders first_frame ahead of last_frame and preserves role tags.
        const context = buildNodeGenerationContext("cfg-video", applied.nodes, applied.connections, composerPrompt);
        expect(context.referenceImages.map((img) => ({ id: img.id, role: img.role }))).toEqual([
            { id: "img-start", role: "first_frame" },
            { id: "img-end", role: "last_frame" },
        ]);

        // 3a. OpenAI video request sends img-start as first_frame and img-end as last_frame.
        vi.mocked(axios.post).mockResolvedValueOnce({ data: { id: "vid-openai-1" } });
        await createVideoGenerationTask(makeBaseConfig({ apiFormat: "openai" }), context.prompt, context.referenceImages);
        const openAiBody = vi.mocked(axios.post).mock.calls[0]?.[1] as FormData;
        expect(openAiBody).toBeInstanceOf(FormData);
        const firstBlob = openAiBody.get("first_frame") as File;
        const lastBlob = openAiBody.get("last_frame") as File;
        expect(await readFileAsDataUrl(firstBlob)).toBe(START_PNG);
        expect(await readFileAsDataUrl(lastBlob)).toBe(END_PNG);

        // 3b. Gemini video request sends img-start as image and img-end as lastFrame.
        vi.mocked(axios.post).mockResolvedValueOnce({ data: { name: "operations/vid-gemini-1" } });
        await createVideoGenerationTask(makeBaseConfig({ apiFormat: "gemini", model: "veo-3", videoModel: "veo-3" }), context.prompt, context.referenceImages);
        const geminiPayload = vi.mocked(axios.post).mock.calls[1]?.[1] as { instances: Array<{ image?: { bytesBase64Encoded: string }; lastFrame?: { bytesBase64Encoded: string } }> };
        expect(geminiPayload.instances[0]?.image?.bytesBase64Encoded).toBe(START_PNG.split(",")[1]);
        expect(geminiPayload.instances[0]?.lastFrame?.bytesBase64Encoded).toBe(END_PNG.split(",")[1]);
    });

    it("maps a lone last_frame reference strictly to last slot instead of first_frame", () => {
        const { first, last } = resolveVideoFrameImages([{ id: "only-end", role: "last_frame" }]);
        expect(first).toBeUndefined();
        expect(last?.id).toBe("only-end");
    });

    it("keeps frames mode for 3+ images when explicit frame roles are tagged, while keeping reference fallback for 3+ untagged images", async () => {
        expect(resolveVideoMode("frames", [{ role: "style" }, { role: "last_frame" }, { role: "first_frame" }])).toBe("frames");
        expect(resolveVideoMode("frames", [{}, {}, {}])).toBe("reference");
        expect(resolveVideoMode("reference", [{ role: "first_frame" }, { role: "last_frame" }])).toBe("reference");

        const refs = [
            { id: "img-style", name: "style.png", type: "image/png", dataUrl: END_PNG, role: "style" as const },
            { id: "img-end", name: "end.png", type: "image/png", dataUrl: END_PNG, role: "last_frame" as const },
            { id: "img-start", name: "start.png", type: "image/png", dataUrl: START_PNG, role: "first_frame" as const },
        ];

        vi.mocked(axios.post).mockResolvedValueOnce({ data: { id: "vid-openai-3refs" } });
        await createVideoGenerationTask(makeBaseConfig({ apiFormat: "openai", videoMode: "frames" }), "3 refs with explicit frame roles", refs);
        const body = vi.mocked(axios.post).mock.calls[0]?.[1] as FormData;
        expect(body.get("mode")).toBe("frames");
        expect(await readFileAsDataUrl(body.get("first_frame") as File)).toBe(START_PNG);
        expect(await readFileAsDataUrl(body.get("last_frame") as File)).toBe(END_PNG);
        expect(body.getAll("image[]")).toHaveLength(0);
    });

    it("preserves frame slot alignment and role metadata for custom video plugin scripts when only last_frame is provided", async () => {
        const captured: { images?: string[]; params?: Record<string, unknown>; firstSlotTruthy?: boolean; secondSlot?: string } = {};
        const script = `
            const firstSlotTruthy = Boolean(images[0]);
            const secondSlot = images[1];
            return { url: "https://cdn.example.com/out.mp4#" + JSON.stringify({ firstSlotTruthy, secondSlot, mode: params.mode, firstFrame: params.firstFrame || null, lastFrame: params.lastFrame || null, imageRoles: params.imageRoles }) };
        `;
        const config = makeBaseConfig({
            model: "custom-vid",
            videoModel: "custom-vid",
            videoMode: "frames",
            channels: [
                {
                    id: "ch-plugin",
                    name: "Plugin Channel",
                    baseUrl: "https://api.example.com/v1",
                    apiKey: "test-key",
                    apiFormat: "openai",
                    models: [{ name: "custom-vid", capability: "video", script }],
                },
            ],
        });

        const task = await createVideoGenerationTask(config, "End-frame only transition", [{ id: "only-end", name: "end.png", type: "image/png", dataUrl: END_PNG, role: "last_frame" }]);
        expect(task.provider).toBe("plugin");

        // Retrieve stored plugin result via pollVideoGenerationTask to verify exact script inputs.
        const { pollVideoGenerationTask } = await import("@/services/api/video");
        const polled = await pollVideoGenerationTask(config, task);
        expect(polled.status).toBe("completed");
        if (polled.status !== "completed") throw new Error("expected completed");
        const payload = JSON.parse(String(polled.result.url).split("#")[1] || "{}") as {
            firstSlotTruthy: boolean;
            secondSlot: string;
            mode: string;
            firstFrame: string | null;
            lastFrame: string | null;
            imageRoles: (string | null)[];
        };
        captured.firstSlotTruthy = payload.firstSlotTruthy;
        captured.secondSlot = payload.secondSlot;
        expect(captured.firstSlotTruthy).toBe(false);
        expect(captured.secondSlot).toBe(END_PNG);
        expect(payload.mode).toBe("frames");
        expect(payload.firstFrame).toBeNull();
        expect(payload.lastFrame).toBe(END_PNG);
        expect(payload.imageRoles).toEqual([null, "last_frame"]);

        const reordered = await createVideoGenerationTask(config, "Explicit frame slots", [
            { id: "style", name: "style.png", type: "image/png", dataUrl: START_PNG, role: "style" },
            { id: "end", name: "end.png", type: "image/png", dataUrl: END_PNG, role: "last_frame" },
            { id: "start", name: "start.png", type: "image/png", dataUrl: START_PNG, role: "first_frame" },
        ]);
        const result = await pollVideoGenerationTask(config, reordered);
        if (result.status !== "completed") throw new Error("expected completed");
        const reorderedPayload = JSON.parse(String(result.result.url).split("#")[1] || "{}");
        expect(reorderedPayload).toMatchObject({
            mode: "frames",
            firstFrame: START_PNG,
            lastFrame: END_PNG,
            imageRoles: ["first_frame", "last_frame"],
        });
    });
});
