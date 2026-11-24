import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCanvasHistory } from "@/pages/canvas/hooks/use-canvas-history";
import { useCanvasState } from "@/pages/canvas/hooks/use-canvas-state";
import { createMockNode } from "@/test/helpers";
import { CanvasNodeType } from "@/types/canvas";

describe("useCanvasHistory", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("records node edits with memoized stable setters and supports undo/redo", () => {
        const { result } = renderHook(() => {
            const canvasState = useCanvasState();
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
            });
            return { canvasState, history };
        });

        const initialNode = createMockNode({ id: "n1", type: CanvasNodeType.Text, title: "First" });
        const secondNode = createMockNode({ id: "n2", type: CanvasNodeType.Text, title: "Second" });

        act(() => {
            result.current.canvasState.setters.setNodes([initialNode]);
            result.current.history.initializeHistory({
                nodes: [initialNode],
                connections: [],
                chatSessions: [],
                activeChatId: null,
                backgroundMode: "lines",
                showImageInfo: false,
            });
            result.current.canvasState.setters.setProjectLoaded(true);
        });

        const settersRef = result.current.canvasState.setters;

        act(() => {
            result.current.canvasState.setters.setNodes([initialNode, secondNode]);
        });

        // Unrelated UI state changes must keep setters stable and must NOT cancel the 180ms history commit.
        act(() => {
            vi.advanceTimersByTime(100);
            result.current.canvasState.setters.setHoveredNodeId("n1");
        });
        expect(result.current.canvasState.setters).toBe(settersRef);

        act(() => {
            vi.advanceTimersByTime(100);
        });
        expect(result.current.canvasState.state.historyState.canUndo).toBe(true);

        act(() => {
            result.current.history.undo();
            vi.advanceTimersByTime(10);
        });
        expect(result.current.canvasState.state.nodes.map((n) => n.id)).toEqual(["n1"]);
        expect(result.current.canvasState.state.historyState.canRedo).toBe(true);

        act(() => {
            result.current.history.redo();
            vi.advanceTimersByTime(10);
        });
        expect(result.current.canvasState.state.nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
    });

    it("flushes pending debounced edit when undo is triggered within 180ms", () => {
        const { result } = renderHook(() => {
            const canvasState = useCanvasState();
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
            });
            return { canvasState, history };
        });

        const n1 = createMockNode({ id: "n1", type: CanvasNodeType.Text, title: "First" });
        const n2 = createMockNode({ id: "n2", type: CanvasNodeType.Text, title: "Second" });

        act(() => {
            result.current.canvasState.setters.setNodes([n1]);
            result.current.history.initializeHistory({
                nodes: [n1],
                connections: [],
                chatSessions: [],
                activeChatId: null,
                backgroundMode: "lines",
                showImageInfo: false,
            });
            result.current.canvasState.setters.setProjectLoaded(true);
        });

        act(() => {
            result.current.canvasState.setters.setNodes([n1, n2]);
            vi.advanceTimersByTime(50);
        });

        // Undo before the 180ms commit debounce expires must still revert n2 cleanly.
        act(() => {
            result.current.history.undo();
            vi.advanceTimersByTime(10);
        });
        expect(result.current.canvasState.state.nodes.map((n) => n.id)).toEqual(["n1"]);
        expect(result.current.canvasState.state.historyState.canRedo).toBe(true);
    });

    it("commitAtomicChange records external mutations immediately and preserves pending user edit before it", () => {
        const onHistoryApplied = vi.fn();
        const { result } = renderHook(() => {
            const canvasState = useCanvasState();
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
                onHistoryApplied,
            });
            return { canvasState, history };
        });

        const n0 = createMockNode({ id: "n0", type: CanvasNodeType.Text, title: "Initial" });
        const nUser = createMockNode({ id: "n-user", type: CanvasNodeType.Text, title: "User" });
        const nAgent = createMockNode({ id: "n-agent", type: CanvasNodeType.Text, title: "Agent" });

        act(() => {
            result.current.canvasState.setters.setNodes([n0]);
            result.current.history.initializeHistory({
                nodes: [n0],
                connections: [],
                chatSessions: [],
                activeChatId: null,
                backgroundMode: "lines",
                showImageInfo: false,
            });
            result.current.canvasState.setters.setProjectLoaded(true);
        });

        // User adds nUser, then within 40ms (still uncommitted) an external Agent adds nAgent.
        act(() => {
            result.current.canvasState.setters.setNodes([n0, nUser]);
            vi.advanceTimersByTime(40);
        });

        act(() => {
            const beforeNodes = result.current.canvasState.refs.nodesRef.current;
            const beforeConnections = result.current.canvasState.refs.connectionsRef.current;
            const afterNodes = [n0, nUser, nAgent];
            result.current.history.commitAtomicChange({ nodes: beforeNodes, connections: beforeConnections }, { nodes: afterNodes, connections: beforeConnections });
            result.current.canvasState.setters.setNodes(afterNodes);
        });

        // Immediately undo at t = 0ms: reverts ONLY the Agent step and fires onHistoryApplied.
        expect(result.current.canvasState.state.historyState.canUndo).toBe(true);
        act(() => {
            result.current.history.undo();
            vi.advanceTimersByTime(10);
        });
        expect(result.current.canvasState.state.nodes.map((n) => n.id)).toEqual(["n0", "n-user"]);
        expect(onHistoryApplied).toHaveBeenCalledTimes(1);

        // Second undo reverts the user's prior step.
        act(() => {
            result.current.history.undo();
            vi.advanceTimersByTime(10);
        });
        expect(result.current.canvasState.state.nodes.map((n) => n.id)).toEqual(["n0"]);
    });

    it.each([0, 180])("ordinary undo and redo preserve a manual pan after an Agent viewport change (%ims)", (commitDelay) => {
        const { result } = renderHook(() => {
            const { state, setters, refs } = useCanvasState();
            const history = useCanvasHistory({ ...state, setters, refs });
            return { state, setters, refs, history };
        });
        const agentViewport = { x: 250, y: -120, k: 1.5 };
        const manualViewport = { x: 400, y: 70, k: 1.5 };
        const node = createMockNode({ id: "user-edit" });

        act(() => {
            const { state, setters, history } = result.current;
            history.initializeHistory(state);
            setters.setProjectLoaded(true);
        });
        act(() => {
            const { state, setters, history } = result.current;
            history.commitAtomicChange(state, { ...state, viewport: agentViewport });
            setters.setViewport(agentViewport);
        });
        act(() => result.current.setters.setViewport(manualViewport));
        act(() => result.current.setters.setNodes([node]));
        act(() => vi.advanceTimersByTime(commitDelay));

        act(() => result.current.history.undo());
        expect(result.current.state.nodes).toEqual([]);
        expect(result.current.state.viewport).toEqual(manualViewport);
        act(() => result.current.history.redo());
        expect(result.current.state.nodes).toEqual([node]);
        expect(result.current.state.viewport).toEqual(manualViewport);

        act(() => result.current.history.undo());
        act(() => result.current.history.undo());
        expect(result.current.state.viewport).toEqual({ x: 0, y: 0, k: 1 });
    });
});
