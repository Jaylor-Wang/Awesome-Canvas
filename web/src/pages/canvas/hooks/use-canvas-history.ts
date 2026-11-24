import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { CanvasHistoryEntry } from "./use-canvas-history-types";
import type { CanvasStateSetters, CanvasStateRefs } from "./use-canvas-state";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";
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
        Partial<Pick<CanvasStateSetters, "setSelectedNodeIds" | "setSelectedConnectionId" | "setContextMenu" | "setViewport">>;
    refs: Pick<CanvasStateRefs, "nodesRef" | "connectionsRef"> & Partial<Pick<CanvasStateRefs, "viewportRef">>;
    onHistoryApplied?: (entry: CanvasHistoryEntry) => void;
};

function isSameArrayRef<T>(a: T[], b: T[]): boolean {
    return a === b || (a.length === 0 && b.length === 0);
}

function isSameViewport(a?: ViewportTransform, b?: ViewportTransform): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.x === b.x && a.y === b.y && a.k === b.k;
}

function documentSnapshot(entry: CanvasHistoryEntry): CanvasHistoryEntry {
    const { viewport: _viewport, ...document } = entry;
    return document;
}

function isSameHistoryEntry(a: CanvasHistoryEntry | null, b: CanvasHistoryEntry): boolean {
    return Boolean(
        a &&
        isSameArrayRef(a.nodes, b.nodes) &&
        isSameArrayRef(a.connections, b.connections) &&
        isSameArrayRef(a.chatSessions, b.chatSessions) &&
        a.activeChatId === b.activeChatId &&
        a.backgroundMode === b.backgroundMode &&
        a.showImageInfo === b.showImageInfo,
    );
}

/**
 * Manages undo/redo history for the canvas.
 * Debounces history commits explicitly on canvas document state changes so
 * unrelated UI rerenders never cancel or stall history snapshots.
 */
export function useCanvasHistory(params: UseHistoryParams) {
    const { projectLoaded, nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo, setters, refs, onHistoryApplied } = params;
    const onHistoryAppliedRef = useRef(onHistoryApplied);
    onHistoryAppliedRef.current = onHistoryApplied;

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
            lastHistoryRef.current = documentSnapshot(entry);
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

    /**
     * Synchronously records an atomic mutation (e.g. external MCP apply_ops, including viewport changes) onto the single canvas history stack
     * so immediate TopBar Undo / Ctrl+Z restores the exact pre-mutation state without waiting for the 180ms debounce.
     */
    const commitAtomicChange = useCallback(
        (before: Pick<CanvasHistoryEntry, "nodes" | "connections" | "viewport">, after: Pick<CanvasHistoryEntry, "nodes" | "connections" | "viewport">) => {
            const nodesUnchanged = isSameArrayRef(before.nodes, after.nodes);
            const connectionsUnchanged = isSameArrayRef(before.connections, after.connections);
            const viewportChanged = Boolean(before.viewport && after.viewport && !isSameViewport(before.viewport, after.viewport));
            if (nodesUnchanged && connectionsUnchanged && !viewportChanged) return;
            const hadPendingCommit = historyCommitTimerRef.current !== null;
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            const beforeEntry: CanvasHistoryEntry = {
                ...latestEntryRef.current,
                nodes: before.nodes,
                connections: before.connections,
                ...(viewportChanged && before.viewport ? { viewport: before.viewport } : {}),
            };
            const afterEntry: CanvasHistoryEntry = {
                ...latestEntryRef.current,
                nodes: after.nodes,
                connections: after.connections,
            };
            const nextPast = [...historyRef.current.past];
            if (hadPendingCommit && lastHistoryRef.current && !isSameHistoryEntry(lastHistoryRef.current, beforeEntry)) {
                nextPast.push(lastHistoryRef.current);
            }
            nextPast.push(beforeEntry);
            historyRef.current = {
                past: nextPast.slice(-50),
                future: [],
            };
            lastHistoryRef.current = afterEntry;
            latestEntryRef.current = afterEntry;
            setters.setHistoryState({ canUndo: true, canRedo: false });
        },
        [setters],
    );

    const undo = useCallback(() => {
        const current: CanvasHistoryEntry = {
            ...latestEntryRef.current,
            nodes: refs.nodesRef.current,
            connections: refs.connectionsRef.current,
        };
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
            // Flush the uncommitted debounced snapshot before popping so Ctrl+Z within 180ms undoes the latest edit instead of skipping it.
            if (lastHistoryRef.current && !isSameHistoryEntry(lastHistoryRef.current, current)) {
                historyRef.current.past = [...historyRef.current.past.slice(-49), lastHistoryRef.current];
                historyRef.current.future = [];
            }
        }
        const { past, future } = historyRef.current;
        if (!past.length) return;
        const previous = past[past.length - 1];
        if (!previous) return;

        // Preserve current viewport on the redo entry whenever this history step restores a viewport.
        const currentForFuture: CanvasHistoryEntry = previous.viewport && refs.viewportRef?.current ? { ...current, viewport: refs.viewportRef.current } : current;

        applyingHistoryRef.current = true;
        refs.nodesRef.current = previous.nodes;
        refs.connectionsRef.current = previous.connections;
        setters.setNodes(previous.nodes);
        setters.setConnections(previous.connections);
        setters.setChatSessions(previous.chatSessions);
        setters.setActiveChatId(previous.activeChatId);
        setters.setBackgroundMode(previous.backgroundMode);
        setters.setShowImageInfo(previous.showImageInfo);
        if (previous.viewport) {
            if (refs.viewportRef) refs.viewportRef.current = previous.viewport;
            setters.setViewport?.(previous.viewport);
        }
        setters.setSelectedNodeIds?.(new Set());
        setters.setSelectedConnectionId?.(null);
        setters.setContextMenu?.(null);
        historyRef.current = {
            past: past.slice(0, -1),
            future: [currentForFuture, ...future],
        };
        // Only the stack entry may restore the viewport. Ordinary edits use the document baseline.
        lastHistoryRef.current = documentSnapshot(previous);
        latestEntryRef.current = lastHistoryRef.current;
        setters.setHistoryState({
            canUndo: past.length > 1,
            canRedo: true,
        });
        onHistoryAppliedRef.current?.(previous);

        setTimeout(() => {
            applyingHistoryRef.current = false;
        }, 0);
    }, [refs, setters]);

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
            ...(next.viewport && refs.viewportRef?.current ? { viewport: refs.viewportRef.current } : {}),
        };

        applyingHistoryRef.current = true;
        refs.nodesRef.current = next.nodes;
        refs.connectionsRef.current = next.connections;
        setters.setNodes(next.nodes);
        setters.setConnections(next.connections);
        setters.setChatSessions(next.chatSessions);
        setters.setActiveChatId(next.activeChatId);
        setters.setBackgroundMode(next.backgroundMode);
        setters.setShowImageInfo(next.showImageInfo);
        if (next.viewport) {
            if (refs.viewportRef) refs.viewportRef.current = next.viewport;
            setters.setViewport?.(next.viewport);
        }
        setters.setSelectedNodeIds?.(new Set());
        setters.setSelectedConnectionId?.(null);
        setters.setContextMenu?.(null);
        historyRef.current = {
            past: [...past, current],
            future: future.slice(1),
        };
        lastHistoryRef.current = documentSnapshot(next);
        latestEntryRef.current = lastHistoryRef.current;
        setters.setHistoryState({
            canUndo: true,
            canRedo: future.length > 1,
        });
        onHistoryAppliedRef.current?.(next);

        setTimeout(() => {
            applyingHistoryRef.current = false;
        }, 0);
    }, [refs, setters]);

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

        if (isSameHistoryEntry(lastHistoryRef.current, next)) {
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
        commitAtomicChange,
        pauseHistory,
        resumeHistory,
        historyRef,
        lastHistoryRef,
        historyPausedRef,
    };
}
