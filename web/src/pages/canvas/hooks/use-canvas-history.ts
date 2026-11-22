import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { CanvasHistoryEntry } from "./use-canvas-history-types";
import type { CanvasStateSetters, CanvasStateRefs } from "./use-canvas-state";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData } from "@/types/canvas";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";

export type UseHistoryParams = {
    projectLoaded: boolean;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    setters: Pick<CanvasStateSetters, "setNodes" | "setConnections" | "setChatSessions" | "setActiveChatId" | "setBackgroundMode" | "setShowImageInfo" | "setHistoryState"> &
        Partial<Pick<CanvasStateSetters, "setSelectedNodeIds" | "setSelectedConnectionId" | "setContextMenu">>;
    refs: Pick<CanvasStateRefs, "nodesRef" | "connectionsRef">;
};

/**
 * Manages undo/redo history for the canvas.
 * Debounces history commits explicitly on canvas document state changes so
 * unrelated UI rerenders never cancel or stall history snapshots.
 */
export function useCanvasHistory(params: UseHistoryParams) {
    const { projectLoaded, nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo, setters, refs } = params;

    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);

    const latestEntryRef = useRef<CanvasHistoryEntry>({
        nodes,
        connections,
        chatSessions,
        activeChatId,
        backgroundMode,
        showImageInfo,
    });
    latestEntryRef.current = {
        nodes,
        connections,
        chatSessions,
        activeChatId,
        backgroundMode,
        showImageInfo,
    };

    const clearHistory = useCallback(() => {
        historyRef.current = { past: [], future: [] };
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        lastHistoryRef.current = null;
        setters.setHistoryState({ canUndo: false, canRedo: false });
    }, [setters]);

    const initializeHistory = useCallback(
        (entry: CanvasHistoryEntry) => {
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = entry;
            setters.setHistoryState({ canUndo: false, canRedo: false });
        },
        [setters],
    );

    const pauseHistory = useCallback(() => {
        historyPausedRef.current = true;
    }, []);

    const resumeHistory = useCallback(() => {
        historyPausedRef.current = false;
    }, []);

    const undo = useCallback(() => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        const { past, future } = historyRef.current;
        if (!past.length) return;
        const previous = past[past.length - 1];
        if (!previous) return;
        const current: CanvasHistoryEntry = {
            ...latestEntryRef.current,
            nodes: refs.nodesRef.current,
            connections: refs.connectionsRef.current,
        };

        applyingHistoryRef.current = true;
        setters.setNodes(previous.nodes);
        setters.setConnections(previous.connections);
        setters.setChatSessions(previous.chatSessions);
        setters.setActiveChatId(previous.activeChatId);
        setters.setBackgroundMode(previous.backgroundMode);
        setters.setShowImageInfo(previous.showImageInfo);
        setters.setSelectedNodeIds?.(new Set());
        setters.setSelectedConnectionId?.(null);
        setters.setContextMenu?.(null);
        historyRef.current = {
            past: past.slice(0, -1),
            future: [current, ...future],
        };
        lastHistoryRef.current = previous;
        setters.setHistoryState({
            canUndo: past.length > 1,
            canRedo: true,
        });

        setTimeout(() => {
            applyingHistoryRef.current = false;
        }, 0);
    }, [refs.connectionsRef, refs.nodesRef, setters]);

    const redo = useCallback(() => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        const { past, future } = historyRef.current;
        if (!future.length) return;
        const next = future[0];
        if (!next) return;
        const current: CanvasHistoryEntry = {
            ...latestEntryRef.current,
            nodes: refs.nodesRef.current,
            connections: refs.connectionsRef.current,
        };

        applyingHistoryRef.current = true;
        setters.setNodes(next.nodes);
        setters.setConnections(next.connections);
        setters.setChatSessions(next.chatSessions);
        setters.setActiveChatId(next.activeChatId);
        setters.setBackgroundMode(next.backgroundMode);
        setters.setShowImageInfo(next.showImageInfo);
        setters.setSelectedNodeIds?.(new Set());
        setters.setSelectedConnectionId?.(null);
        setters.setContextMenu?.(null);
        historyRef.current = {
            past: [...past, current],
            future: future.slice(1),
        };
        lastHistoryRef.current = next;
        setters.setHistoryState({
            canUndo: true,
            canRedo: future.length > 1,
        });

        setTimeout(() => {
            applyingHistoryRef.current = false;
        }, 0);
    }, [refs.connectionsRef, refs.nodesRef, setters]);

    // Auto-commit history with debounce strictly when document state actually changes
    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;

        const next: CanvasHistoryEntry = {
            nodes,
            connections,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
        };
        const previous = lastHistoryRef.current;

        if (
            previous?.nodes === next.nodes &&
            previous.connections === next.connections &&
            previous.chatSessions === next.chatSessions &&
            previous.activeChatId === next.activeChatId &&
            previous.backgroundMode === next.backgroundMode &&
            previous.showImageInfo === next.showImageInfo
        ) {
            return;
        }

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);

        historyCommitTimerRef.current = setTimeout(() => {
            const last = lastHistoryRef.current;
            if (!last) return;

            historyRef.current.past = [...historyRef.current.past.slice(-49), last];
            historyRef.current.future = [];
            setters.setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = latestEntryRef.current;
            historyCommitTimerRef.current = null;
        }, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, nodes, projectLoaded, setters, showImageInfo]);

    // Sync refs on state change
    useLayoutEffect(() => {
        refs.nodesRef.current = nodes;
        refs.connectionsRef.current = connections;
    }, [connections, nodes, refs.connectionsRef, refs.nodesRef]);

    return {
        undo,
        redo,
        clearHistory,
        initializeHistory,
        pauseHistory,
        resumeHistory,
        historyRef,
        lastHistoryRef,
        historyPausedRef,
    };
}
