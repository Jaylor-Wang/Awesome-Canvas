import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useMcpBridge } from "../use-mcp-bridge";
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

vi.mock("@/services/api/canvas-mcp", () => ({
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
    let generateNodeRef: { current: ReturnType<typeof vi.fn> };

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
        generateNodeRef = { current: vi.fn().mockResolvedValue(undefined) };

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

    function setupBridge(overrides = {}) {
        return renderHook(() =>
            useMcpBridge({
                projectId: "proj-1",
                title: "Test Project",
                nodes: nodesRef.current,
                connections: connectionsRef.current,
                selectedNodeIds: selectedNodeIdsRef.current,
                viewport: viewportRef.current,
                nodesRef,
                connectionsRef,
                selectedNodeIdsRef,
                viewportRef,
                generateNodeRef,
                setNodes,
                setConnections,
                setSelectedNodeIds,
                setSelectedConnectionId,
                setViewport,
                setContextMenu,
                ...overrides,
            }),
        );
    }

    it("should mount canvas context to useMcpStore on render", () => {
        setupBridge();

        const context = useMcpStore.getState().canvasContext;
        expect(context).not.toBeNull();
        expect(context?.snapshot.projectId).toBe("proj-1");
        expect(context?.snapshot.title).toBe("Test Project");
        expect(context?.canUndo).toBe(false);
    });

    it("should apply canvas_apply_ops adding node and retain undo snapshot", () => {
        const { result } = setupBridge();

        act(() => {
            result.current.applyAgentOps([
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

        expect(setNodes).toHaveBeenCalled();
        const updatedNodes = nodesRef.current;
        expect(updatedNodes.some((n) => n.id === "node-new")).toBe(true);

        const context = useMcpStore.getState().canvasContext;
        expect(context?.canUndo).toBe(true);
    });

    it("should undo canvas_apply_ops and restore previous state", () => {
        const { result } = setupBridge();

        act(() => {
            result.current.applyAgentOps([
                {
                    type: "add_node",
                    id: "node-new",
                    nodeType: "text",
                    title: "New Agent Node",
                    position: { x: 300, y: 400 },
                },
            ]);
        });

        expect(nodesRef.current.some((n) => n.id === "node-new")).toBe(true);

        const context = useMcpStore.getState().canvasContext;
        expect(context?.canUndo).toBe(true);

        act(() => {
            context?.undoOps();
        });

        expect(nodesRef.current.some((n) => n.id === "node-new")).toBe(false);
        expect(nodesRef.current.length).toBe(2);
        expect(useMcpStore.getState().canvasContext?.canUndo).toBe(false);
    });

    it("should handle run_generation op by calling generateNodeRef", async () => {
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

        expect(generateNodeRef.current).toHaveBeenCalledWith("node-1", "text", "Generate novel prompt");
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
