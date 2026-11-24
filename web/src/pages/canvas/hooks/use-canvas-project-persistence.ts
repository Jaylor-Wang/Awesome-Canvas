import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";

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

    const projectSaveTimerRef = useRef<number | undefined>(undefined);
    const viewportSaveTimerRef = useRef<number | undefined>(undefined);
    const projectLoadedRef = useRef(projectLoaded);
    projectLoadedRef.current = projectLoaded;
    const loadedProjectIdRef = useRef<string | null>(null);
    const onMissingProjectRef = useRef(onMissingProject);
    onMissingProjectRef.current = onMissingProject;
    const initializeHistoryRef = useRef(initializeHistory);
    initializeHistoryRef.current = initializeHistory;

    const flushPendingProjectSave = useCallback(
        (targetProjectId = projectId) => {
            const canPersistTarget = projectLoadedRef.current && loadedProjectIdRef.current === targetProjectId;
            if (projectSaveTimerRef.current !== undefined) {
                clearTimeout(projectSaveTimerRef.current);
                projectSaveTimerRef.current = undefined;
                if (canPersistTarget && latestProjectDataRef.current) {
                    updateProject(targetProjectId, latestProjectDataRef.current);
                }
            }
            if (viewportSaveTimerRef.current !== undefined) {
                clearTimeout(viewportSaveTimerRef.current);
                viewportSaveTimerRef.current = undefined;
                if (canPersistTarget && viewportRef.current) {
                    updateProject(targetProjectId, { viewport: viewportRef.current });
                }
            }
        },
        [latestProjectDataRef, projectId, updateProject, viewportRef],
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
            setNodes(restoredNodes);
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            initializeHistoryRef.current({
                nodes: restoredNodes,
                connections: project.connections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            });
            loadedProjectIdRef.current = projectId;
            projectLoadedRef.current = true;
            setProjectLoaded(true);
        };
        void restore();

        return () => {
            cancelled = true;
        };
    }, [hydrated, openProject, projectId, setActiveChatId, setBackgroundMode, setChatSessions, setConnections, setNodes, setProjectLoaded, setShowImageInfo, setViewport]);

    useEffect(() => {
        if (!projectLoaded || loadedProjectIdRef.current !== projectId || historyPausedRef.current) return;
        clearTimeout(projectSaveTimerRef.current);
        projectSaveTimerRef.current = window.setTimeout(() => {
            projectSaveTimerRef.current = undefined;
            if (loadedProjectIdRef.current === projectId && latestProjectDataRef.current) {
                updateProject(projectId, latestProjectDataRef.current);
            }
        }, PROJECT_SAVE_DEBOUNCE_MS);
    }, [activeChatId, backgroundMode, chatSessions, connections, historyPausedRef, latestProjectDataRef, nodes, projectId, projectLoaded, showImageInfo, updateProject]);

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

    return { flushPendingProjectSave };
}
