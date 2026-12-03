import { useRef } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCanvasProjectPersistence } from "@/pages/canvas/hooks/use-canvas-project-persistence";
import { useCanvasState } from "@/pages/canvas/hooks/use-canvas-state";
import { flushPendingCanvasPersist, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { createMockNode } from "@/test/helpers";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const { mockSetItem, mockGetItem, mockRemoveItem, hydrateCanvasImagesMock, hydrateAssistantImagesMock } = vi.hoisted(() => ({
    mockSetItem: vi.fn().mockResolvedValue(undefined),
    mockGetItem: vi.fn().mockResolvedValue(null),
    mockRemoveItem: vi.fn().mockResolvedValue(undefined),
    hydrateCanvasImagesMock: vi.fn<(nodes: CanvasNodeData[]) => Promise<CanvasNodeData[]>>(),
    hydrateAssistantImagesMock: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/workspace-state", () => ({
    workspaceCanvasStorage: {
        getItem: (...args: unknown[]) => mockGetItem(...args),
        saveProject: (project: unknown) => mockSetItem("project", JSON.stringify(project)),
        deleteProjects: () => mockRemoveItem(),
        canKeepaliveProject: () => true,
        canKeepaliveDeletions: () => true,
        getLoadErrors: () => [],
        removeItem: (...args: unknown[]) => mockRemoveItem(...args),
    },
}));

vi.mock("@/lib/canvas/canvas-generation-helpers", () => ({
    hydrateCanvasImages: (nodes: CanvasNodeData[]) => hydrateCanvasImagesMock(nodes),
    hydrateAssistantImages: (sessions: unknown[]) => hydrateAssistantImagesMock(sessions),
    resetInterruptedGeneration: (nodes: CanvasNodeData[]) => nodes,
}));

function makeProject(id: string, title: string, nodes: CanvasNodeData[]) {
    const now = "2026-11-24T00:00:00.000Z";
    return {
        id,
        title,
        createdAt: now,
        updatedAt: now,
        nodes,
        connections: [],
        chatSessions: [],
        activeChatId: null,
        backgroundMode: "lines" as const,
        showImageInfo: false,
        viewport: { x: 0, y: 0, k: 1 },
    };
}

describe("useCanvasProjectPersistence", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        hydrateAssistantImagesMock.mockResolvedValue([]);
        useCanvasStore.setState({ hydrated: true, projects: [], deletedProjects: [] });
    });

    afterEach(async () => {
        await flushPendingCanvasPersist();
        vi.useRealTimers();
    });

    it("cancels stale async restore from project A when switching to project B so A never overwrites B", async () => {
        const nodeA = createMockNode({ id: "node-a", type: CanvasNodeType.Text, title: "From Project A" });
        const nodeB = createMockNode({ id: "node-b", type: CanvasNodeType.Text, title: "From Project B" });

        useCanvasStore.setState({
            hydrated: true,
            projects: [makeProject("proj-a", "Project A", [nodeA]), makeProject("proj-b", "Project B", [nodeB])],
        });

        let resolveHydrateA!: (nodes: CanvasNodeData[]) => void;
        hydrateCanvasImagesMock.mockImplementation((nodes) => {
            if (nodes[0]?.id === "node-a") {
                return new Promise<CanvasNodeData[]>((resolve) => {
                    resolveHydrateA = resolve;
                });
            }
            return Promise.resolve(nodes);
        });

        const { result, rerender } = renderHook(
            ({ projectId }: { projectId: string }) => {
                const canvasState = useCanvasState();
                const latestProjectDataRef = {
                    current: {
                        nodes: canvasState.state.nodes,
                        connections: canvasState.state.connections,
                        chatSessions: canvasState.state.chatSessions,
                        activeChatId: canvasState.state.activeChatId,
                        backgroundMode: canvasState.state.backgroundMode,
                        showImageInfo: canvasState.state.showImageInfo,
                    },
                };
                const openProject = useCanvasStore((s) => s.openProject);
                const updateProject = useCanvasStore((s) => s.updateProject);
                useCanvasProjectPersistence({
                    projectId,
                    hydrated: true,
                    projectLoaded: canvasState.state.projectLoaded,
                    openProject,
                    updateProject,
                    onMissingProject: vi.fn(),
                    latestProjectDataRef,
                    viewportRef: canvasState.refs.viewportRef,
                    historyPausedRef: { current: false },
                    nodes: canvasState.state.nodes,
                    connections: canvasState.state.connections,
                    chatSessions: canvasState.state.chatSessions,
                    activeChatId: canvasState.state.activeChatId,
                    backgroundMode: canvasState.state.backgroundMode,
                    showImageInfo: canvasState.state.showImageInfo,
                    viewport: canvasState.state.viewport,
                    setNodes: canvasState.setters.setNodes,
                    setConnections: canvasState.setters.setConnections,
                    setChatSessions: canvasState.setters.setChatSessions,
                    setActiveChatId: canvasState.setters.setActiveChatId,
                    setBackgroundMode: canvasState.setters.setBackgroundMode,
                    setShowImageInfo: canvasState.setters.setShowImageInfo,
                    setViewport: canvasState.setters.setViewport,
                    setProjectLoaded: canvasState.setters.setProjectLoaded,
                    initializeHistory: vi.fn(),
                });
                return canvasState;
            },
            { initialProps: { projectId: "proj-a" } },
        );

        // Switch immediately to project B while project A's hydration is still pending.
        rerender({ projectId: "proj-b" });
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(result.current.state.projectLoaded).toBe(true);
        expect(result.current.state.nodes.map((n) => n.id)).toEqual(["node-b"]);

        // Now resolve project A's slow hydration AFTER project B is already active.
        await act(async () => {
            resolveHydrateA([nodeA]);
            await Promise.resolve();
            await Promise.resolve();
            vi.advanceTimersByTime(500);
        });

        // Project B in UI and in persisted store must remain completely untouched.
        expect(result.current.state.nodes.map((n) => n.id)).toEqual(["node-b"]);
        expect(
            useCanvasStore
                .getState()
                .openProject("proj-b")
                ?.nodes.map((n) => n.id),
        ).toEqual(["node-b"]);
        expect(
            useCanvasStore
                .getState()
                .openProject("proj-a")
                ?.nodes.map((n) => n.id),
        ).toEqual(["node-a"]);
    });

    it("exposes a media restore error and reloads the same project on retry", async () => {
        const node = createMockNode({ id: "restored" });
        const error = new Error("Media unavailable");
        useCanvasStore.setState({ projects: [makeProject("proj-1", "Project 1", [node])] });
        await flushPendingCanvasPersist();
        hydrateCanvasImagesMock.mockRejectedValueOnce(error).mockResolvedValueOnce([node]);
        const store = useCanvasStore.getState();
        const { result } = renderHook(() => {
            const { state, refs, setters } = useCanvasState();
            const { nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo } = state;
            const payload = { nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo };
            const latestProjectDataRef = useRef(payload);
            latestProjectDataRef.current = payload;
            const persistence = useCanvasProjectPersistence({
                ...state,
                ...refs,
                ...setters,
                projectId: "proj-1",
                hydrated: true,
                openProject: store.openProject,
                updateProject: store.updateProject,
                onMissingProject: vi.fn(),
                latestProjectDataRef,
                historyPausedRef: { current: false },
                initializeHistory: vi.fn(),
            });
            return { ...persistence, state };
        });
        await act(async () => {});
        expect(result.current.restoreError).toBe(error);
        expect(result.current.state.projectLoaded).toBe(false);
        expect(store.openProject("proj-1")?.nodes).toEqual([node]);
        await act(async () => result.current.retryProjectRestore());
        expect(result.current.restoreError).toBeNull();
        expect(result.current.state.projectLoaded).toBe(true);
        expect(result.current.state.nodes).toEqual([node]);
        mockSetItem.mockClear();
        await act(async () => vi.advanceTimersByTimeAsync(500));
        expect(mockSetItem).not.toHaveBeenCalled();
    });

    it.each(["pagehide", "unmount"])("flushes buffered nodes and viewport before the debounce expires on %s", async (trigger) => {
        const initialNode = createMockNode({ id: "n1", type: CanvasNodeType.Text, title: "Before Edit" });
        const editedNode = createMockNode({ id: "n1", type: CanvasNodeType.Text, title: "Last-Millisecond Edit" });

        useCanvasStore.setState({
            hydrated: true,
            projects: [makeProject("proj-1", "Project 1", [initialNode])],
        });
        hydrateCanvasImagesMock.mockImplementation(async (nodes) => nodes);

        const { result, unmount } = renderHook(() => {
            const canvasState = useCanvasState();
            const latestProjectDataRef = {
                current: {
                    nodes: canvasState.state.nodes,
                    connections: canvasState.state.connections,
                    chatSessions: canvasState.state.chatSessions,
                    activeChatId: canvasState.state.activeChatId,
                    backgroundMode: canvasState.state.backgroundMode,
                    showImageInfo: canvasState.state.showImageInfo,
                },
            };
            const openProject = useCanvasStore((s) => s.openProject);
            const updateProject = useCanvasStore((s) => s.updateProject);
            useCanvasProjectPersistence({
                projectId: "proj-1",
                hydrated: true,
                projectLoaded: canvasState.state.projectLoaded,
                openProject,
                updateProject,
                onMissingProject: vi.fn(),
                latestProjectDataRef,
                viewportRef: canvasState.refs.viewportRef,
                historyPausedRef: { current: false },
                nodes: canvasState.state.nodes,
                connections: canvasState.state.connections,
                chatSessions: canvasState.state.chatSessions,
                activeChatId: canvasState.state.activeChatId,
                backgroundMode: canvasState.state.backgroundMode,
                showImageInfo: canvasState.state.showImageInfo,
                viewport: canvasState.state.viewport,
                setNodes: canvasState.setters.setNodes,
                setConnections: canvasState.setters.setConnections,
                setChatSessions: canvasState.setters.setChatSessions,
                setActiveChatId: canvasState.setters.setActiveChatId,
                setBackgroundMode: canvasState.setters.setBackgroundMode,
                setShowImageInfo: canvasState.setters.setShowImageInfo,
                setViewport: canvasState.setters.setViewport,
                setProjectLoaded: canvasState.setters.setProjectLoaded,
                initializeHistory: vi.fn(),
            });
            return canvasState;
        });

        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(result.current.state.projectLoaded).toBe(true);
        mockSetItem.mockClear();

        // Neither change has reached the store when the page goes away.
        act(() => {
            result.current.setters.setNodes([editedNode]);
            result.current.setters.setViewport({ x: 120, y: -40, k: 1.25 });
            result.current.refs.viewportRef.current = { x: 120, y: -40, k: 1.25 };
            vi.advanceTimersByTime(20);
        });
        expect(mockSetItem).not.toHaveBeenCalled();

        await act(async () => {
            if (trigger === "unmount") unmount();
            else window.dispatchEvent(new Event("pagehide"));
            await flushPendingCanvasPersist();
        });

        expect(useCanvasStore.getState().openProject("proj-1")?.nodes[0]?.title).toBe("Last-Millisecond Edit");
        expect(useCanvasStore.getState().openProject("proj-1")?.viewport).toEqual({ x: 120, y: -40, k: 1.25 });
        // Coalesced microtask storage writes both buffered updates in a single storage transaction.
        expect(mockSetItem).toHaveBeenCalledTimes(1);
        const persistedRaw = mockSetItem.mock.calls[0]?.[1] as string;
        expect(persistedRaw).toContain("Last-Millisecond Edit");
        expect(persistedRaw).toContain('"k":1.25');
    });
});
