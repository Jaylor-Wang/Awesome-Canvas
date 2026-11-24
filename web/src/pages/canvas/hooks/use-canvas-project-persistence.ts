import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";

import { hydrateAssistantImages, hydrateCanvasImages, resetInterruptedGeneration } from "@/lib/canvas/canvas-generation-helpers";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";
import { registerCanvasBeforeFlush, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";
import type { CanvasHistoryEntry } from "./use-canvas-history-types";

export const PROJECT_SAVE_DEBOUNCE_MS = 150;
export const VIEWPORT_SAVE_DEBOUNCE_MS = 500;

export type ProjectPersistPayload = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

export type UseCanvasProjectPersistenceParams = {
    projectId: string;
    hydrated: boolean;
    projectLoaded: boolean;
    openProject: (id: string) => CanvasProject | null;
    updateProject: (id: string, patch: Partial<Pick<CanvasProject, "nodes" | "connections" | "chatSessions" | "activeChatId" | "backgroundMode" | "showImageInfo" | "viewport">>) => void;
    onMissingProject: () => void;
    latestProjectDataRef: RefObject<ProjectPersistPayload>;
    viewportRef: RefObject<ViewportTransform>;
    historyPausedRef: RefObject<boolean>;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    viewport: ViewportTransform;
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    setChatSessions: Dispatch<SetStateAction<CanvasAssistantSession[]>>;
    setActiveChatId: Dispatch<SetStateAction<string | null>>;
    setBackgroundMode: Dispatch<SetStateAction<CanvasBackgroundMode>>;
    setShowImageInfo: Dispatch<SetStateAction<boolean>>;
    setViewport: Dispatch<SetStateAction<ViewportTransform>>;
    setProjectLoaded: Dispatch<SetStateAction<boolean>>;
    initializeHistory: (entry: CanvasHistoryEntry) => void;
};

/**
 * Manages project hydration with cancellation against stale async switches,
 * debounced store updates, and synchronous flush on unmount / visibilitychange / pagehide / beforeunload.
 */
export function useCanvasProjectPersistence(params: UseCanvasProjectPersistenceParams) {
    const {
        projectId,
        hydrated,
        projectLoaded,
        openProject,
        updateProject,
        onMissingProject,
        latestProjectDataRef,
        viewportRef,
        historyPausedRef,
        nodes,
        connections,
        chatSessions,
        activeChatId,
        backgroundMode,
        showImageInfo,
        viewport,
        setNodes,
        setConnections,
        setChatSessions,
        setActiveChatId,
        setBackgroundMode,
        setShowImageInfo,
        setViewport,
        setProjectLoaded,
        initializeHistory,
    } = params;

    const [restoreError, setRestoreError] = useState<Error | null>(null);
    const [restoreAttempt, setRestoreAttempt] = useState(0);
    const retryProjectRestore = () => {
        setRestoreError(null);
        setRestoreAttempt((attempt) => attempt + 1);
    };

    const savedProjectDataRef = useRef<ProjectPersistPayload | null>(null);
    const projectSaveTimerRef = useRef<number | undefined>(undefined);
    const viewportSaveTimerRef = useRef<number | undefined>(undefined);
    const projectLoadedRef = useRef(projectLoaded);
    projectLoadedRef.current = projectLoaded;
    const loadedProjectIdRef = useRef<string | null>(null);
    const onMissingProjectRef = useRef(onMissingProject);
    onMissingProjectRef.current = onMissingProject;
    const initializeHistoryRef = useRef(initializeHistory);
    initializeHistoryRef.current = initializeHistory;

    const persistDocumentChanges = useCallback(
        (targetProjectId: string) => {
            const previous = savedProjectDataRef.current;
            const next = latestProjectDataRef.current;
            if (!previous || loadedProjectIdRef.current !== targetProjectId) return;
            const fields = Object.keys(previous) as Array<keyof ProjectPersistPayload>;
            const patch = Object.fromEntries(fields.filter((key) => previous[key] !== next[key]).map((key) => [key, next[key]]));
            if (!Object.keys(patch).length) return;
            updateProject(targetProjectId, patch);
            savedProjectDataRef.current = next;
        },
        [latestProjectDataRef, updateProject],
    );

    const flushPendingProjectSave = useCallback(
        (targetProjectId = projectId) => {
            const canPersistTarget = projectLoadedRef.current && loadedProjectIdRef.current === targetProjectId;
            if (projectSaveTimerRef.current !== undefined) {
                clearTimeout(projectSaveTimerRef.current);
                projectSaveTimerRef.current = undefined;
                if (canPersistTarget) persistDocumentChanges(targetProjectId);
            }
            if (viewportSaveTimerRef.current !== undefined) {
                clearTimeout(viewportSaveTimerRef.current);
                viewportSaveTimerRef.current = undefined;
                if (canPersistTarget && viewportRef.current) {
                    updateProject(targetProjectId, { viewport: viewportRef.current });
                }
            }
        },
        [persistDocumentChanges, projectId, updateProject, viewportRef],
    );

    // Restore project state with explicit cancellation so a slow hydration for project A can never overwrite project B.
    useEffect(() => {
        if (!hydrated) return;
        let cancelled = false;
        loadedProjectIdRef.current = null;
        projectLoadedRef.current = false;
        setProjectLoaded(false);
        const project = openProject(projectId);
        if (!project) {
            onMissingProjectRef.current();
            return;
        }

        const restore = async () => {
            const restoredNodes = await hydrateCanvasImages(resetInterruptedGeneration(project.nodes));
            if (cancelled) return;
            const restoredSessions = await hydrateAssistantImages(project.chatSessions || []);
            if (cancelled) return;
            const restored: ProjectPersistPayload = {
                nodes: restoredNodes,
                connections: project.connections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            // Restoring browser-local media URLs must not overwrite edits from another tab.
            savedProjectDataRef.current = restored;
            setNodes(restored.nodes);
            setConnections(restored.connections);
            setChatSessions(restored.chatSessions);
            setActiveChatId(restored.activeChatId);
            setBackgroundMode(restored.backgroundMode);
            setShowImageInfo(restored.showImageInfo);
            setViewport(project.viewport);
            initializeHistoryRef.current(restored);
            loadedProjectIdRef.current = projectId;
            projectLoadedRef.current = true;
            setProjectLoaded(true);
        };
        setRestoreError(null);
        void restore().catch((error: unknown) => {
            if (!cancelled) setRestoreError(error instanceof Error ? error : new Error("Failed to restore canvas project", { cause: error }));
        });

        return () => {
            cancelled = true;
        };
    }, [hydrated, openProject, projectId, restoreAttempt, setActiveChatId, setBackgroundMode, setChatSessions, setConnections, setNodes, setProjectLoaded, setShowImageInfo, setViewport]);

    useEffect(() => {
        if (!projectLoaded || loadedProjectIdRef.current !== projectId || historyPausedRef.current) return;
        clearTimeout(projectSaveTimerRef.current);
        projectSaveTimerRef.current = window.setTimeout(() => {
            projectSaveTimerRef.current = undefined;
            persistDocumentChanges(projectId);
        }, PROJECT_SAVE_DEBOUNCE_MS);
    }, [activeChatId, backgroundMode, chatSessions, connections, historyPausedRef, nodes, persistDocumentChanges, projectId, projectLoaded, showImageInfo]);

    useEffect(() => {
        if (!projectLoaded || loadedProjectIdRef.current !== projectId) return;
        clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = window.setTimeout(() => {
            viewportSaveTimerRef.current = undefined;
            if (loadedProjectIdRef.current === projectId && viewportRef.current) {
                updateProject(projectId, { viewport: viewportRef.current });
            }
        }, VIEWPORT_SAVE_DEBOUNCE_MS);
        // The project cleanup owns the pending timer so it can flush the viewport on unmount.
    }, [projectId, projectLoaded, updateProject, viewport, viewportRef]);

    // Flush buffered page edits synchronously into store on unmount, project switch, tab hide, pagehide, or beforeunload.
    useEffect(() => {
        const flushCurrent = () => flushPendingProjectSave(projectId);
        const unregisterBeforeFlush = registerCanvasBeforeFlush(flushCurrent);
        return () => {
            unregisterBeforeFlush();
            flushCurrent();
        };
    }, [flushPendingProjectSave, projectId]);

    return { flushPendingProjectSave, restoreError, retryProjectRestore };
}
