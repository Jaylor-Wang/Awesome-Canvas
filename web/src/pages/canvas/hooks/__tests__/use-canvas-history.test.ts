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
});
