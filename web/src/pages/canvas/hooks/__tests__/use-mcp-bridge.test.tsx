import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCanvasHistory } from "../use-canvas-history";
import { useCanvasState } from "../use-canvas-state";
import { useMcpBridge } from "../use-mcp-bridge";
import { createCanvasGenerationRuns } from "@/lib/canvas/canvas-generation-runs";
import type { CanvasGenerationMode } from "@/types/canvas";
import { useCanvasGenerationOrchestrator } from "../use-canvas-generation-orchestrator";
import { requestGeneration } from "@/services/api/image";
import { uploadImage } from "@/services/image-storage";
import type { MessageInstance } from "antd/es/message/interface";
import { useMcpStore } from "../../../../stores/use-mcp-store";
import { CanvasNodeType, type CanvasNodeData, type CanvasConnection, type ViewportTransform } from "../../../../types/canvas";
import { createMockNode, createMockConnection, createMockViewport } from "../../../../test/helpers";
import * as canvasMcpApi from "../../../../services/api/canvas-mcp";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", () => ({
    useNavigate: () => mockNavigate,
}));

vi.mock("antd", () => ({
    message: {
        info: vi.fn(),
        error: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
    },
}));

vi.mock("@/stores/canvas/use-canvas-store", () => ({ useCanvasStore: vi.fn() }));
vi.mock("@/stores/use-config-store", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/stores/use-config-store")>();
    const config = { ...actual.defaultConfig, model: "test-model", count: "1" };
    return {
        ...actual,
        useEffectiveConfig: () => config,
        useConfigStore: (select: (state: { isAiConfigReady: () => boolean }) => unknown) => select({ isAiConfigReady: () => true }),
    };
});
vi.mock("@/services/api/image", () => ({ requestGeneration: vi.fn() }));
vi.mock("@/services/image-storage", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/services/image-storage")>()), uploadImage: vi.fn() }));

vi.mock("@/services/api/canvas-mcp", () => ({
    activateAgentClient: vi.fn().mockResolvedValue(true),
    connectCanvasBridge: vi.fn(),
    disconnectCanvasBridge: vi.fn(),
    discoverAgentConfig: vi.fn().mockResolvedValue({ token: "test-token" }),
    postState: vi.fn().mockResolvedValue({ ok: true }),
    postToolResult: vi.fn().mockResolvedValue({ ok: true }),
}));

describe("useMcpBridge", () => {
    let initialNodes: CanvasNodeData[];
    let initialConnections: CanvasConnection[];
    let initialViewport: ViewportTransform;
    let selectedNodeIds: Set<string>;

    let nodesRef: { current: CanvasNodeData[] };
    let connectionsRef: { current: CanvasConnection[] };
    let selectedNodeIdsRef: { current: Set<string> };
    let viewportRef: { current: ViewportTransform };
    let executeGeneration: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
    let generationRuns: ReturnType<typeof createCanvasGenerationRuns>;

    const generateNode = (nodeId: string, mode: CanvasGenerationMode, prompt: string, queued: boolean) =>
        generationRuns.run(
            nodeId,
            mode,
            prompt,
            () => executeGeneration(),
            () => {},
            "Canceled",
            queued,
        );
    const getGenerationTask = (id: string) => generationRuns.get(id);
    const removeGenerationNodes = (ids: Iterable<string>) => generationRuns.remove(ids, "Canceled");

    let setNodes: ReturnType<typeof vi.fn>;
    let setConnections: ReturnType<typeof vi.fn>;
    let setSelectedNodeIds: ReturnType<typeof vi.fn>;
    let setSelectedConnectionId: ReturnType<typeof vi.fn>;
    let setViewport: ReturnType<typeof vi.fn>;
    let setContextMenu: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.clearAllMocks();
        useMcpStore.getState().setCanvasContext(null);
        useMcpStore.getState().setMcpState({ connected: false, clientCount: 0 });

        initialNodes = [createMockNode({ id: "node-1", type: CanvasNodeType.Text, title: "Node 1" }), createMockNode({ id: "node-2", type: CanvasNodeType.Image, title: "Node 2" })];
        initialConnections = [createMockConnection({ id: "conn-1", fromNodeId: "node-1", toNodeId: "node-2" })];
        initialViewport = createMockViewport({ x: 10, y: 20, k: 1 });
        selectedNodeIds = new Set(["node-1"]);

        nodesRef = { current: [...initialNodes] };
        connectionsRef = { current: [...initialConnections] };
        selectedNodeIdsRef = { current: new Set(selectedNodeIds) };
        viewportRef = { current: { ...initialViewport } };
        generationRuns = createCanvasGenerationRuns();
        executeGeneration = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);

        setNodes = vi.fn((update) => {
            if (typeof update === "function") {
                nodesRef.current = update(nodesRef.current);
            } else {
                nodesRef.current = update;
            }
        });

        setConnections = vi.fn((update) => {
            if (typeof update === "function") {
                connectionsRef.current = update(connectionsRef.current);
            } else {
                connectionsRef.current = update;
            }
        });

        setSelectedNodeIds = vi.fn((update) => {
            if (typeof update === "function") {
                selectedNodeIdsRef.current = update(selectedNodeIdsRef.current);
            } else {
                selectedNodeIdsRef.current = update;
            }
        });

        setSelectedConnectionId = vi.fn();
        setViewport = vi.fn((update) => {
            if (typeof update === "function") {
                viewportRef.current = update(viewportRef.current);
            } else {
                viewportRef.current = update;
            }
        });
        setContextMenu = vi.fn();
    });

    function useTestBridge(overrides: Partial<Parameters<typeof useMcpBridge>[0]> = {}) {
        return useMcpBridge({
            projectId: "proj-1",
            projectLoaded: true,
            title: "Test Project",
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            selectedNodeIds: selectedNodeIdsRef.current,
            viewport: viewportRef.current,
            nodesRef,
            connectionsRef,
            selectedNodeIdsRef,
            viewportRef,
            generateNode,
            getGenerationTask,
            removeGenerationNodes,
            setNodes,
            setConnections,
            setSelectedNodeIds,
            setSelectedConnectionId,
            setViewport,
            setContextMenu,
            ...overrides,
        });
    }

    function setupBridge() {
        return renderHook(() => useTestBridge());
    }

    it("waits for project restoration before exposing a snapshot or accepting writes", async () => {
        const { result, rerender } = renderHook(
            ({ projectLoaded }) =>
                useMcpBridge({
                    projectId: "proj-1",
                    projectLoaded,
                    title: "Restored project",
                    nodes: projectLoaded ? initialNodes : [],
                    connections: initialConnections,
                    selectedNodeIds,
                    viewport: initialViewport,
                    nodesRef,
                    connectionsRef,
                    selectedNodeIdsRef,
                    viewportRef,
                    generateNode,
                    getGenerationTask,
                    removeGenerationNodes,
                    setNodes,
                    setConnections,
                    setSelectedNodeIds,
                    setSelectedConnectionId,
                    setViewport,
                    setContextMenu,
                }),
            { initialProps: { projectLoaded: false } },
        );

        expect(canvasMcpApi.connectCanvasBridge).not.toHaveBeenCalled();
        expect(useMcpStore.getState().canvasContext).toBeNull();
        expect(() => result.current.applyAgentOps([{ type: "add_node" }])).toThrow("[NO_CANVAS]");
        expect(setNodes).not.toHaveBeenCalled();
        expect(canvasMcpApi.postState).not.toHaveBeenCalled();

        await act(async () => rerender({ projectLoaded: true }));
        const callbacks = vi.mocked(canvasMcpApi.connectCanvasBridge).mock.lastCall?.[3];
        if (!callbacks || typeof callbacks === "function") throw new Error("Expected bridge callbacks");
        act(() => callbacks.onConnected?.());
        expect(canvasMcpApi.postState).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.any(String), expect.objectContaining({ nodes: initialNodes }));
    });

    it("activates only a focused, connected canvas and removes the focus listener on unmount", async () => {
        const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
        try {
            const { unmount } = setupBridge();
            await act(async () => {});
            const callbacks = vi.mocked(canvasMcpApi.connectCanvasBridge).mock.lastCall?.[3];
            if (!callbacks || typeof callbacks === "function") throw new Error("Expected bridge callbacks");
            act(() => callbacks.onConnected?.({ clientId: "test" }));
            expect(canvasMcpApi.activateAgentClient).not.toHaveBeenCalled();
            focus.mockReturnValue(true);
            window.dispatchEvent(new Event("focus"));
            expect(canvasMcpApi.activateAgentClient).toHaveBeenCalledOnce();
            expect(vi.mocked(canvasMcpApi.postState).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(canvasMcpApi.activateAgentClient).mock.invocationCallOrder[0]!);
            unmount();
            window.dispatchEvent(new Event("focus"));
            expect(canvasMcpApi.activateAgentClient).toHaveBeenCalledOnce();
        } finally {
            focus.mockRestore();
        }
    });

    it("should mount canvas context to useMcpStore on render", () => {
        setupBridge();

        const context = useMcpStore.getState().canvasContext;
        expect(context).not.toBeNull();
        expect(context?.snapshot.projectId).toBe("proj-1");
        expect(context?.snapshot.title).toBe("Test Project");
        expect(context?.canUndo).toBe(false);
    });

    it("should apply canvas_apply_ops into unified main canvas history and undo immediately via TopBar/Ctrl+Z path", async () => {
        const { result } = renderHook(() => {
            const canvasState = useCanvasState();
            const syncRef = { current: null as ((override?: { nodes: CanvasNodeData[]; connections: CanvasConnection[]; selectedNodeIds?: string[] }) => void) | null };
            const history = useCanvasHistory({
                projectLoaded: canvasState.state.projectLoaded,
                nodes: canvasState.state.nodes,
                connections: canvasState.state.connections,
                chatSessions: canvasState.state.chatSessions,
                activeChatId: canvasState.state.activeChatId,
                backgroundMode: canvasState.state.backgroundMode,
                showImageInfo: canvasState.state.showImageInfo,
                setters: canvasState.setters,
                refs: canvasState.refs,
                onHistoryApplied: (entry) => {
                    syncRef.current?.({ nodes: entry.nodes, connections: entry.connections, selectedNodeIds: [] });
                },
            });
            const bridge = useMcpBridge({
                projectId: "proj-1",
                projectLoaded: canvasState.state.projectLoaded,
                title: "Test Project",
                nodes: canvasState.state.nodes,
                connections: canvasState.state.connections,
                selectedNodeIds: canvasState.state.selectedNodeIds,
                viewport: canvasState.state.viewport,
                nodesRef: canvasState.refs.nodesRef,
                connectionsRef: canvasState.refs.connectionsRef,
                selectedNodeIdsRef: canvasState.refs.selectedNodeIdsRef,
                viewportRef: canvasState.refs.viewportRef,
                generateNode,
                getGenerationTask,
                removeGenerationNodes,
                commitHistoryChange: history.commitAtomicChange,
                undoCanvas: history.undo,
                canUndo: canvasState.state.historyState.canUndo,
                setNodes: canvasState.setters.setNodes,
                setConnections: canvasState.setters.setConnections,
                setSelectedNodeIds: canvasState.setters.setSelectedNodeIds,
                setSelectedConnectionId: canvasState.setters.setSelectedConnectionId,
                setViewport: canvasState.setters.setViewport,
                setContextMenu: canvasState.setters.setContextMenu,
            });
            syncRef.current = bridge.syncSnapshotNow;
            return { canvasState, history, bridge };
        });

        await act(async () => {
            result.current.canvasState.setters.setNodes(initialNodes);
            result.current.canvasState.setters.setConnections(initialConnections);
            result.current.history.initializeHistory({
                nodes: initialNodes,
                connections: initialConnections,
                chatSessions: [],
                activeChatId: null,
                backgroundMode: "lines",
                showImageInfo: false,
            });
            result.current.canvasState.setters.setProjectLoaded(true);
            await Promise.resolve();
        });

        act(() => {
            result.current.bridge.applyAgentOps([
                {
                    type: "add_node",
                    id: "node-new",
                    nodeType: "text",
                    title: "New Agent Node",
                    position: { x: 300, y: 400 },
                    width: 240,
                    height: 120,
                },
            ]);
        });

        expect(result.current.canvasState.state.nodes.some((n) => n.id === "node-new")).toBe(true);
        // Main history state (used by TopBar Undo button and Ctrl+Z) is immediately undoable without waiting 180ms.
        expect(result.current.canvasState.state.historyState.canUndo).toBe(true);
        expect(useMcpStore.getState().canvasContext?.canUndo).toBe(true);

        vi.mocked(canvasMcpApi.postState).mockClear();

        // Trigger the EXACT UI / shortcut undo entry (history.undo), NOT a separate agent snapshot.
        act(() => {
            result.current.history.undo();
        });

        expect(result.current.canvasState.state.nodes.some((n) => n.id === "node-new")).toBe(false);
        expect(result.current.canvasState.state.nodes.length).toBe(2);
        expect(result.current.canvasState.state.historyState.canUndo).toBe(false);
        expect(result.current.canvasState.state.historyState.canRedo).toBe(true);
        expect(canvasMcpApi.postState).toHaveBeenCalledWith(
            expect.any(String),
            expect.any(String),
            expect.any(String),
            expect.objectContaining({
                projectId: "proj-1",
                nodes: expect.not.arrayContaining([expect.objectContaining({ id: "node-new" })]),
            }),
        );

        // Redo restores the Agent node cleanly.
        act(() => {
            result.current.history.redo();
        });
        expect(result.current.canvasState.state.nodes.some((n) => n.id === "node-new")).toBe(true);

        // Legacy store context undoOps delegates to the exact same history.undo().
        act(() => {
            useMcpStore.getState().canvasContext?.undoOps();
        });
        expect(result.current.canvasState.state.nodes.some((n) => n.id === "node-new")).toBe(false);
    });

    it("records standalone set_viewport and mixed batches in unified history and restores viewport on undo/redo", async () => {
        const { result } = renderHook(() => {
            const canvasState = useCanvasState();
            const syncRef = {
                current: null as ((override?: { nodes: CanvasNodeData[]; connections: CanvasConnection[]; selectedNodeIds?: string[]; viewport?: ViewportTransform }) => void) | null,
            };
            const history = useCanvasHistory({
                projectLoaded: canvasState.state.projectLoaded,
                nodes: canvasState.state.nodes,
                connections: canvasState.state.connections,
                chatSessions: canvasState.state.chatSessions,
                activeChatId: canvasState.state.activeChatId,
                backgroundMode: canvasState.state.backgroundMode,
                showImageInfo: canvasState.state.showImageInfo,
                setters: canvasState.setters,
                refs: canvasState.refs,
                onHistoryApplied: (entry) => {
                    syncRef.current?.({
                        nodes: entry.nodes,
                        connections: entry.connections,
                        selectedNodeIds: [],
                        ...(entry.viewport ? { viewport: entry.viewport } : {}),
                    });
                },
            });
            const bridge = useMcpBridge({
                projectId: "proj-1",
                projectLoaded: canvasState.state.projectLoaded,
                title: "Test Project",
                nodes: canvasState.state.nodes,
                connections: canvasState.state.connections,
                selectedNodeIds: canvasState.state.selectedNodeIds,
                viewport: canvasState.state.viewport,
                nodesRef: canvasState.refs.nodesRef,
                connectionsRef: canvasState.refs.connectionsRef,
                selectedNodeIdsRef: canvasState.refs.selectedNodeIdsRef,
                viewportRef: canvasState.refs.viewportRef,
                generateNode,
                getGenerationTask,
                removeGenerationNodes,
                commitHistoryChange: history.commitAtomicChange,
                undoCanvas: history.undo,
                canUndo: canvasState.state.historyState.canUndo,
                setNodes: canvasState.setters.setNodes,
                setConnections: canvasState.setters.setConnections,
                setSelectedNodeIds: canvasState.setters.setSelectedNodeIds,
                setSelectedConnectionId: canvasState.setters.setSelectedConnectionId,
                setViewport: canvasState.setters.setViewport,
                setContextMenu: canvasState.setters.setContextMenu,
            });
            syncRef.current = bridge.syncSnapshotNow;
            return { canvasState, history, bridge };
        });

        await act(async () => {
            result.current.canvasState.setters.setNodes(initialNodes);
            result.current.canvasState.setters.setConnections(initialConnections);
            result.current.canvasState.setters.setViewport({ x: 10, y: 20, k: 1 });
            result.current.canvasState.refs.viewportRef.current = { x: 10, y: 20, k: 1 };
            result.current.history.initializeHistory({
                nodes: initialNodes,
                connections: initialConnections,
                chatSessions: [],
                activeChatId: null,
                backgroundMode: "lines",
                showImageInfo: false,
            });
            result.current.canvasState.setters.setProjectLoaded(true);
            await Promise.resolve();
        });

        // 1. Standalone set_viewport must push a history entry and revert cleanly.
        act(() => {
            result.current.bridge.applyAgentOps([{ type: "set_viewport", viewport: { x: 250, y: -120, k: 1.5 } }]);
        });
        expect(result.current.canvasState.state.viewport).toEqual({ x: 250, y: -120, k: 1.5 });
        expect(result.current.canvasState.state.historyState.canUndo).toBe(true);

        vi.mocked(canvasMcpApi.postState).mockClear();
        act(() => {
            result.current.history.undo();
        });
        expect(result.current.canvasState.state.viewport).toEqual({ x: 10, y: 20, k: 1 });
        expect(canvasMcpApi.postState).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.any(String), expect.objectContaining({ viewport: { x: 10, y: 20, k: 1 } }));

        act(() => {
            result.current.history.redo();
        });
        expect(result.current.canvasState.state.viewport).toEqual({ x: 250, y: -120, k: 1.5 });

        // 2. Mixed batch (add_node + set_viewport) must revert BOTH nodes and viewport together.
        act(() => {
            result.current.bridge.applyAgentOps([
                { type: "add_node", id: "node-mixed", nodeType: "text", title: "Mixed" },
                { type: "set_viewport", viewport: { x: -50, y: 80, k: 0.75 } },
            ]);
        });
        expect(result.current.canvasState.state.nodes.some((n) => n.id === "node-mixed")).toBe(true);
        expect(result.current.canvasState.state.viewport).toEqual({ x: -50, y: 80, k: 0.75 });

        act(() => {
            result.current.history.undo();
        });
        expect(result.current.canvasState.state.nodes.some((n) => n.id === "node-mixed")).toBe(false);
        expect(result.current.canvasState.state.viewport).toEqual({ x: 250, y: -120, k: 1.5 });
    });

    it("reports original batch indices and distinguishes queued generations from invalid targets", async () => {
        const { result } = setupBridge();
        await act(async () => {
            const snapshot = result.current.applyAgentOps([
                { type: "add_node", id: "new-node" },
                { type: "run_generation", nodeId: "new-node", mode: "text", prompt: "Generate text" },
                { type: "update_node", id: "new-node", patch: { title: "Updated" } },
                { type: "run_generation", nodeId: "missing" },
            ]);
            expect(snapshot.appliedOps).toEqual([
                { index: 0, type: "add_node", id: "new-node", success: true },
                { index: 1, type: "run_generation", id: "new-node", success: true, status: "queued" },
                { index: 2, type: "update_node", id: "new-node", success: true },
                { index: 3, type: "run_generation", id: "missing", success: false, error: "Node not found" },
            ]);
            expect(executeGeneration).not.toHaveBeenCalled();
            expect(getGenerationTask("new-node")).toMatchObject({ status: "queued", kind: "text", prompt: "Generate text" });
        });
        expect(executeGeneration).toHaveBeenCalledTimes(1);
    });

    it("passes the mode and prompt to the generation lifecycle", async () => {
        const { result } = setupBridge();

        act(() => {
            result.current.applyAgentOps([
                {
                    type: "run_generation",
                    nodeId: "node-1",
                    mode: "text",
                    prompt: "Generate novel prompt",
                },
            ]);
        });

        await act(async () => {
            const { promise, resolve } = Promise.withResolvers<void>();
            setTimeout(resolve, 10);
            await promise;
        });

        expect(getGenerationTask("node-1")).toMatchObject({ status: "succeeded", kind: "text", prompt: "Generate novel prompt" });
    });

    it("waits for every queued generation regardless of status response limit", async () => {
        vi.useFakeTimers();
        try {
            const first = Promise.withResolvers<boolean>();
            const second = Promise.withResolvers<boolean>();
            executeGeneration.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
            const { result } = setupBridge();
            await act(async () => {});
            const callbacks = vi.mocked(canvasMcpApi.connectCanvasBridge).mock.lastCall?.[3];
            if (!callbacks || typeof callbacks === "function") throw new Error("Expected bridge callbacks");
            act(() => {
                result.current.applyAgentOps([
                    { type: "run_generation", nodeId: "node-1" },
                    { type: "run_generation", nodeId: "node-2" },
                ]);
                callbacks.onToolCall?.({ requestId: "wait", name: "generation_get_status", input: { nodeIds: ["node-1", "node-2"], wait: true, limit: 1 } });
            });
            await act(async () => {
                first.resolve(true);
                await vi.advanceTimersByTimeAsync(500);
            });
            expect(canvasMcpApi.postToolResult).not.toHaveBeenCalled();
            await act(async () => {
                second.resolve(false);
                await vi.advanceTimersByTimeAsync(500);
            });
            expect(canvasMcpApi.postToolResult).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.any(String), {
                requestId: "wait",
                result: expect.objectContaining({ total: 2, timedOut: false, summary: { idle: 0, queued: 0, running: 0, succeeded: 1, failed: 1 }, tasks: [expect.objectContaining({ id: "node-1" })] }),
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it("uses the manual retry lifecycle for MCP waits and ignores late replies from a replaced run", async () => {
        vi.useFakeTimers();
        try {
            const first = Promise.withResolvers<Awaited<ReturnType<typeof requestGeneration>>>();
            const retry = Promise.withResolvers<Awaited<ReturnType<typeof requestGeneration>>>();
            const replacement = Promise.withResolvers<Awaited<ReturnType<typeof requestGeneration>>>();
            vi.mocked(requestGeneration).mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise).mockReturnValueOnce(replacement.promise);
            vi.mocked(uploadImage).mockImplementation(async (url) => ({ url: String(url), storageKey: "image:test", width: 10, height: 10, bytes: 1, mimeType: "image/png" }));
            const imageNode = createMockNode({ id: "image", type: CanvasNodeType.Image, metadata: { prompt: "First prompt", generationType: "generation" } });
            nodesRef.current = [imageNode];
            const noop = () => {};
            const { result } = renderHook(() => {
                const generation = useCanvasGenerationOrchestrator({
                    projectId: "test-project",
                    nodesRef,
                    connectionsRef,
                    setNodes,
                    setConnections,
                    setSelectedNodeIds,
                    setSelectedConnectionId,
                    setDialogNodeId: noop,
                    setExpandedBatchNodeIds: noop,
                    setAngleNodeId: noop,
                    setMaskEditNodeId: noop,
                    modal: { confirm: vi.fn() },
                    message: { error: vi.fn() } as unknown as MessageInstance,
                    t: (key) => key,
                });
                const bridge = useTestBridge({ generateNode: generation.handleGenerateNode, getGenerationTask: generation.getGenerationTask, removeGenerationNodes: generation.removeGenerationNodes });
                return { generation, bridge };
            });
            await act(async () => {
                result.current.bridge.applyAgentOps([{ type: "run_generation", nodeId: "image" }]);
                first.resolve([{ dataUrl: "first" }]);
            });
            expect(result.current.generation.getGenerationTask("image")?.status).toBe("succeeded");
            const callbacks = vi.mocked(canvasMcpApi.connectCanvasBridge).mock.lastCall?.[3];
            if (!callbacks || typeof callbacks === "function") throw new Error("Expected bridge callbacks");

            await act(async () => {
                void result.current.generation.handleRetryNode(nodesRef.current[0]!);
                callbacks.onToolCall?.({ requestId: "wait-retry", name: "generation_get_status", input: { nodeIds: ["image"], wait: true } });
            });
            expect(result.current.generation.generationTasks.get("image")?.status).toBe("running");
            expect(canvasMcpApi.postToolResult).not.toHaveBeenCalled();
            const retrySignal = vi.mocked(requestGeneration).mock.calls[1]?.[2]?.signal;
            act(() => {
                void result.current.generation.handleRetryNode(nodesRef.current[0]!);
            });
            expect(retrySignal?.aborted).toBe(true);
            await act(async () => {
                retry.resolve([{ dataUrl: "stale" }]);
                await vi.advanceTimersByTimeAsync(500);
            });
            expect(nodesRef.current[0]?.metadata?.content).toBe("first");
            expect(canvasMcpApi.postToolResult).not.toHaveBeenCalled();
            await act(async () => {
                replacement.reject(new Error("Retry failed"));
                await vi.advanceTimersByTimeAsync(500);
            });
            expect(nodesRef.current[0]?.metadata?.content).toBe("first");
            expect(canvasMcpApi.postToolResult).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.any(String), {
                requestId: "wait-retry",
                result: expect.objectContaining({ timedOut: false, tasks: [expect.objectContaining({ id: "image", status: "failed", error: "Retry failed" })] }),
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it("should trigger connectCanvasBridge and update MCP status", async () => {
        let capturedCallbacks: Parameters<typeof canvasMcpApi.connectCanvasBridge>[3] | undefined;

        vi.mocked(canvasMcpApi.connectCanvasBridge).mockImplementation((_endpoint: string, _token: string, _clientId: string, callbacks: Parameters<typeof canvasMcpApi.connectCanvasBridge>[3]) => {
            capturedCallbacks = callbacks;
        });

        setupBridge();

        await act(async () => {
            const { promise, resolve } = Promise.withResolvers<void>();
            setTimeout(resolve, 10);
            await promise;
        });

        expect(canvasMcpApi.connectCanvasBridge).toHaveBeenCalled();

        act(() => {
            capturedCallbacks?.onConnected?.();
        });

        expect(useMcpStore.getState().connected).toBe(true);
        expect(useMcpStore.getState().clientCount).toBe(1);

        act(() => {
            capturedCallbacks?.onDisconnected?.();
        });

        expect(useMcpStore.getState().connected).toBe(false);
        expect(useMcpStore.getState().clientCount).toBe(0);
    });

    it("should dispatch tool call canvas_apply_ops via bridge and send result", async () => {
        let capturedCallbacks: Parameters<typeof canvasMcpApi.connectCanvasBridge>[3] | undefined;

        vi.mocked(canvasMcpApi.connectCanvasBridge).mockImplementation((_endpoint: string, _token: string, _clientId: string, callbacks: Parameters<typeof canvasMcpApi.connectCanvasBridge>[3]) => {
            capturedCallbacks = callbacks;
        });

        setupBridge();

        await act(async () => {
            const { promise, resolve } = Promise.withResolvers<void>();
            setTimeout(resolve, 10);
            await promise;
        });

        await act(async () => {
            await capturedCallbacks?.onToolCall?.({
                requestId: "req-123",
                name: "canvas_apply_ops",
                input: {
                    ops: [
                        {
                            type: "add_node",
                            id: "node-from-tool",
                            nodeType: "text",
                            title: "Tool Node",
                        },
                    ],
                },
            });
        });

        expect(canvasMcpApi.postToolResult).toHaveBeenCalledWith(
            expect.any(String),
            expect.any(String),
            expect.any(String),
            expect.objectContaining({
                requestId: "req-123",
                result: expect.objectContaining({
                    nodes: expect.arrayContaining([expect.objectContaining({ id: "node-from-tool" })]),
                    appliedOps: expect.arrayContaining([expect.objectContaining({ type: "add_node", id: "node-from-tool", success: true })]),
                }),
            }),
        );
    });

    it("should handle site_navigate with projectId and navigate to project canvas", async () => {
        let capturedCallbacks: Parameters<typeof canvasMcpApi.connectCanvasBridge>[3] | undefined;

        vi.mocked(canvasMcpApi.connectCanvasBridge).mockImplementation((_endpoint: string, _token: string, _clientId: string, callbacks: Parameters<typeof canvasMcpApi.connectCanvasBridge>[3]) => {
            capturedCallbacks = callbacks;
        });

        setupBridge();

        await act(async () => {
            const { promise, resolve } = Promise.withResolvers<void>();
            setTimeout(resolve, 10);
            await promise;
        });

        await act(async () => {
            await capturedCallbacks?.onToolCall?.({
                requestId: "req-nav",
                name: "site_navigate",
                input: { projectId: "project-456" },
            });
        });

        expect(mockNavigate).toHaveBeenCalledWith("/canvas/project-456");
        expect(canvasMcpApi.postToolResult).toHaveBeenCalledWith(
            expect.any(String),
            expect.any(String),
            expect.any(String),
            expect.objectContaining({
                requestId: "req-nav",
                result: { ok: true, path: "/canvas/project-456", projectId: "project-456" },
            }),
        );
    });

    it("reconnects reliably across multiple consecutive disconnects and clears stale token on 4401", async () => {
        vi.useFakeTimers();
        try {
            localStorage.setItem("canvas-agent-token", "stale-token");
            vi.mocked(canvasMcpApi.discoverAgentConfig).mockResolvedValue({ ok: true, token: "fresh-token" });

            let capturedCallbacks: Parameters<typeof canvasMcpApi.connectCanvasBridge>[3] | undefined;
            vi.mocked(canvasMcpApi.connectCanvasBridge).mockImplementation((_endpoint, _token, _clientId, callbacks) => {
                capturedCallbacks = callbacks;
            });

            setupBridge();
            await act(async () => {
                await Promise.resolve();
            });

            expect(canvasMcpApi.connectCanvasBridge).toHaveBeenCalledTimes(1);
            expect(canvasMcpApi.connectCanvasBridge).toHaveBeenLastCalledWith(expect.any(String), "stale-token", expect.any(String), expect.any(Object));

            // 1st disconnect with 4401 must evict cached token and reconnect after 4s with fresh token.
            act(() => {
                if (capturedCallbacks && typeof capturedCallbacks !== "function") {
                    capturedCallbacks.onDisconnected?.({ code: 4401, reason: "invalid token" });
                }
            });
            expect(localStorage.getItem("canvas-agent-token")).toBeNull();

            await act(async () => {
                await vi.advanceTimersByTimeAsync(4000);
            });
            expect(canvasMcpApi.connectCanvasBridge).toHaveBeenCalledTimes(2);
            expect(canvasMcpApi.connectCanvasBridge).toHaveBeenLastCalledWith(expect.any(String), "fresh-token", expect.any(String), expect.any(Object));

            // Simulate successful open followed by a 2nd disconnect; reconnect must fire again.
            act(() => {
                if (capturedCallbacks && typeof capturedCallbacks !== "function") {
                    capturedCallbacks.onConnected?.({ clientId: "c1" });
                    capturedCallbacks.onDisconnected?.({ code: 1006 });
                }
            });
            await act(async () => {
                await vi.advanceTimersByTimeAsync(4000);
            });
            expect(canvasMcpApi.connectCanvasBridge).toHaveBeenCalledTimes(3);
        } finally {
            localStorage.removeItem("canvas-agent-token");
            vi.useRealTimers();
        }
    });
});
