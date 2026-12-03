import { create } from "zustand";
import { devtools, persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import i18n from "@/i18n";
import { workspaceCanvasStorage, type WorkspaceProjectLoadError } from "@/lib/workspace-state";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";
import { getGatewayEndpoint } from "@/services/gateway-endpoint";
import { WorkspaceStorageError } from "@/services/workspace-storage";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";

export type CanvasProject = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    viewport: ViewportTransform;
};

export type CanvasDeletedProject = {
    id: string;
    deletedAt: string;
};

type CanvasStore = {
    hydrated: boolean;
    hydrationError: Error | null;
    persistError: Error | null;
    loadErrors: WorkspaceProjectLoadError[];
    conflictProjectIds: string[];
    multiTabConflictProjectIds: string[];
    projectReloadSeq: Record<string, number>;
    projects: CanvasProject[];
    deletedProjects: CanvasDeletedProject[];
    createProject: (title?: string) => string;
    importProject: (project: Partial<CanvasProject>, allocatedId?: string) => string;
    openProject: (id: string) => CanvasProject | null;
    renameProject: (id: string, title: string) => void;
    deleteProjects: (ids: string[]) => void;
    replaceProjects: (projects: CanvasProject[], deletedProjects?: CanvasDeletedProject[]) => void;
    updateProject: (id: string, patch: Partial<Pick<CanvasProject, "nodes" | "connections" | "chatSessions" | "activeChatId" | "backgroundMode" | "showImageInfo" | "viewport">>) => void;
};

const initialViewport: ViewportTransform = { x: 0, y: 0, k: 1 };
const CANVAS_STORE_KEY = "infinite-canvas:canvas_store";
type PersistedCanvasState = Pick<CanvasStore, "projects" | "deletedProjects">;
const emptyPersistedState: PersistedCanvasState = { projects: [], deletedProjects: [] };
let persistScheduled = false;
let queuedPersistState = emptyPersistedState;
let suppressNextPersist = false;
const pendingProjectWrites = new Map<string, CanvasProject>();
const inFlightProjectWrites = new Set<string>();
const pendingDeletions = new Map<string, CanvasDeletedProject>();
let activeWrite: Promise<void> | null = null;
const beforeFlushListeners = new Set<() => void>();
const openProjectCounts = new Map<string, number>();
const openPeerTabs = new Map<string, Set<string>>();
const remoteUpdatedProjects = new Set<string>();

type SyncChannelMessage =
    | { type: "project-opened"; projectId: string; tabId: string }
    | { type: "project-active"; projectId: string; tabId: string }
    | { type: "project-closed"; projectId: string; tabId: string }
    | { type: "project-saved"; projectId: string; tabId: string }
    | { type: "projects-deleted"; ids: string[]; tabId: string };

const tabId = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : nanoid();
const syncChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(`awesome-canvas:project-sync:${getGatewayEndpoint()}`) : null;

function postSyncMessage(message: SyncChannelMessage) {
    try {
        syncChannel?.postMessage(message);
    } catch {
        // Ignore closed or unavailable BroadcastChannel instances.
    }
}

function removeId(list: string[], id: string) {
    return list.includes(id) ? list.filter((item) => item !== id) : list;
}

function computeMultiTabConflictIds(): string[] {
    const ids = new Set<string>();
    for (const [projectId, count] of openProjectCounts) {
        if (count <= 0) continue;
        if ((openPeerTabs.get(projectId)?.size ?? 0) > 0 || remoteUpdatedProjects.has(projectId)) {
            ids.add(projectId);
        }
    }
    return [...ids];
}

function syncMultiTabConflictState() {
    const next = computeMultiTabConflictIds();
    const prev = useCanvasStore.getState().multiTabConflictProjectIds;
    if (prev.length === next.length && prev.every((id, index) => id === next[index])) return;
    useCanvasStore.setState({ multiTabConflictProjectIds: next });
}

function withSuppressedPersist(apply: () => void) {
    suppressNextPersist = true;
    try {
        apply();
        const { projects, deletedProjects } = useCanvasStore.getState();
        queuedPersistState = { projects, deletedProjects };
    } finally {
        suppressNextPersist = false;
    }
}

if (syncChannel) {
    syncChannel.onmessage = (event: MessageEvent<SyncChannelMessage>) => {
        const msg = event.data;
        if (!msg || msg.tabId === tabId) return;
        if (msg.type === "project-opened" || msg.type === "project-active") {
            let peers = openPeerTabs.get(msg.projectId);
            if (!peers) {
                peers = new Set();
                openPeerTabs.set(msg.projectId, peers);
            }
            peers.add(msg.tabId);
            if (msg.type === "project-opened" && (openProjectCounts.get(msg.projectId) ?? 0) > 0) {
                postSyncMessage({ type: "project-active", projectId: msg.projectId, tabId });
            }
            syncMultiTabConflictState();
            return;
        }
        if (msg.type === "project-closed") {
            const peers = openPeerTabs.get(msg.projectId);
            if (peers) {
                peers.delete(msg.tabId);
                if (!peers.size) openPeerTabs.delete(msg.projectId);
            }
            syncMultiTabConflictState();
            return;
        }
        if (msg.type === "project-saved") {
            if ((openProjectCounts.get(msg.projectId) ?? 0) > 0) {
                remoteUpdatedProjects.add(msg.projectId);
                syncMultiTabConflictState();
            } else if (!hasPendingCanvasWrite(msg.projectId)) {
                void refreshProjectFromWorkspace(msg.projectId).catch(() => undefined);
            }
            return;
        }
        if (msg.type === "projects-deleted") {
            const removed = new Set(msg.ids);
            if ([...removed].some((id) => openProjectCounts.has(id))) flushCanvasPageEdits();
            for (const id of removed) {
                openPeerTabs.delete(id);
                remoteUpdatedProjects.delete(id);
            }
            withSuppressedPersist(() => {
                useCanvasStore.setState((prev) => ({
                    projects: prev.projects.filter((project) => !removed.has(project.id) || hasPendingCanvasWrite(project.id)),
                    multiTabConflictProjectIds: computeMultiTabConflictIds(),
                }));
            });
        }
    };
}

/** Register an open project editor tab so sibling tabs can detect concurrent edits on the same project. */
export function registerOpenCanvasProject(projectId: string): () => void {
    const count = openProjectCounts.get(projectId) ?? 0;
    openProjectCounts.set(projectId, count + 1);
    if (count === 0) postSyncMessage({ type: "project-opened", projectId, tabId });
    syncMultiTabConflictState();
    return () => {
        const next = (openProjectCounts.get(projectId) ?? 1) - 1;
        if (next <= 0) {
            openProjectCounts.delete(projectId);
            remoteUpdatedProjects.delete(projectId);
            postSyncMessage({ type: "project-closed", projectId, tabId });
        } else {
            openProjectCounts.set(projectId, next);
        }
        syncMultiTabConflictState();
    };
}

/** Register a synchronous hook (e.g. active canvas page) to flush buffered edits into store before persist. */
export function registerCanvasBeforeFlush(listener: () => void): () => void {
    beforeFlushListeners.add(listener);
    return () => {
        beforeFlushListeners.delete(listener);
    };
}

export function hasPendingCanvasWrite(projectId: string): boolean {
    return pendingProjectWrites.has(projectId) || inFlightProjectWrites.has(projectId);
}

export function isCanvasConflictError(error: unknown): boolean {
    return error instanceof WorkspaceStorageError && error.status === 409 && (error.code === "PROJECT_CONFLICT" || error.code === "PROJECT_DELETED");
}

function changesById<T extends { id: string }>(before: T[], after: T[]) {
    const previous = new Map(before.map((item) => [item.id, item]));
    const changes = new Map<string, T | null>();
    for (const item of after) {
        if (previous.get(item.id) !== item) changes.set(item.id, item);
        previous.delete(item.id);
    }
    for (const id of previous.keys()) changes.set(id, null);
    return changes;
}

function queueProjectChanges(before: PersistedCanvasState, after: PersistedCanvasState) {
    const projects = changesById(before.projects, after.projects);
    const deletions = changesById(before.deletedProjects, after.deletedProjects);
    if (!projects.size && !deletions.size) return false;
    let queued = false;
    for (const [id, project] of projects) {
        if (project) {
            pendingProjectWrites.set(id, project);
            pendingDeletions.delete(id);
            queued = true;
        }
    }
    for (const [id, deletion] of deletions) {
        if (deletion) {
            pendingProjectWrites.delete(id);
            pendingDeletions.set(id, deletion);
            queued = true;
        }
    }
    return queued;
}

function getFlushableWrites() {
    const conflicted = new Set(useCanvasStore.getState().conflictProjectIds);
    return [...pendingProjectWrites.entries()].filter(([id]) => !conflicted.has(id));
}

function commitPendingPersistNow(options?: { keepalive?: boolean }): Promise<void> {
    persistScheduled = false;
    const writes = getFlushableWrites();
    const deletions = [...pendingDeletions.values()];
    if (activeWrite) {
        return writes.length || deletions.length ? activeWrite.then(() => commitPendingPersistNow(options)) : activeWrite;
    }
    if (!writes.length && !deletions.length) return Promise.resolve();

    for (const [id] of writes) {
        inFlightProjectWrites.add(id);
        pendingProjectWrites.delete(id);
    }
    pendingDeletions.clear();

    const keepalive = Boolean(options?.keepalive);
    const writePromises = writes.map(([id, project]) => workspaceCanvasStorage.saveProject(project, { keepalive }).then(() => id));
    const deletePromise = deletions.length ? workspaceCanvasStorage.deleteProjects(deletions, { keepalive }).then(() => deletions.map((item) => item.id)) : null;

    const batch = (async () => {
        const [writeOutcomes, deleteOutcome] = await Promise.all([Promise.allSettled(writePromises), deletePromise ? Promise.allSettled([deletePromise]) : []]);

        let firstError: Error | null = null;
        const succeededIds: string[] = [];
        const conflictIds = new Set(useCanvasStore.getState().conflictProjectIds);

        writeOutcomes.forEach((outcome, index) => {
            const [id, project] = writes[index]!;
            inFlightProjectWrites.delete(id);
            if (outcome.status === "fulfilled") {
                succeededIds.push(id);
                conflictIds.delete(id);
                postSyncMessage({ type: "project-saved", projectId: id, tabId });
                return;
            }
            if (!pendingProjectWrites.has(id) && !pendingDeletions.has(id)) {
                pendingProjectWrites.set(id, project);
            }
            const err = outcome.reason instanceof Error ? outcome.reason : new Error("Failed to persist canvas projects", { cause: outcome.reason });
            if (isCanvasConflictError(err)) conflictIds.add(id);
            firstError ??= err;
        });

        if (deleteOutcome[0]) {
            const outcome = deleteOutcome[0];
            if (outcome.status === "fulfilled") {
                for (const id of outcome.value) conflictIds.delete(id);
                postSyncMessage({ type: "projects-deleted", ids: outcome.value, tabId });
            } else {
                for (const deletion of deletions) {
                    if (!pendingDeletions.has(deletion.id) && !pendingProjectWrites.has(deletion.id)) {
                        pendingDeletions.set(deletion.id, deletion);
                    }
                }
                const err = outcome.reason instanceof Error ? outcome.reason : new Error("Failed to persist canvas projects", { cause: outcome.reason });
                firstError ??= err;
            }
        }

        if (firstError) {
            useCanvasStore.setState({ persistError: firstError, conflictProjectIds: [...conflictIds] });
            console.error("Failed to persist canvas projects", firstError);
            throw firstError;
        }

        const currentState = useCanvasStore.getState();
        if (!pendingProjectWrites.size && !pendingDeletions.size && !conflictIds.size && (currentState.persistError || currentState.conflictProjectIds.length)) {
            useCanvasStore.setState({ persistError: null, conflictProjectIds: [] });
        } else if (succeededIds.length && currentState.conflictProjectIds.length) {
            useCanvasStore.setState({ conflictProjectIds: [...conflictIds] });
        }
    })();

    activeWrite = batch.finally(() => {
        for (const [id] of writes) inFlightProjectWrites.delete(id);
        activeWrite = null;
    });
    return activeWrite;
}

export function flushCanvasPageEdits() {
    for (const listener of beforeFlushListeners) {
        try {
            listener();
        } catch {
            // Keep flushing remaining listeners and pending store state even if one hook throws.
        }
    }
}

/** 立即刷盘所有待持久化的画布数据（同步排空页面层缓冲，并立刻启动单次落盘写入） */
export function flushPendingCanvasPersist(options?: { keepalive?: boolean }): Promise<void> {
    flushCanvasPageEdits();
    return commitPendingPersistNow(options);
}

function canUnloadWithoutPrompt() {
    const state = useCanvasStore.getState();
    if (state.persistError || state.conflictProjectIds.length > 0 || activeWrite) return false;
    const pendingProjects = [...pendingProjectWrites.values()];
    const deletions = [...pendingDeletions.values()];
    if (!pendingProjects.length && !deletions.length) return true;
    if (workspaceCanvasStorage.canKeepaliveBatch) {
        return workspaceCanvasStorage.canKeepaliveBatch(pendingProjects, deletions);
    }
    if (pendingProjects.some((project) => !(workspaceCanvasStorage.canKeepaliveProject?.(project) ?? false))) return false;
    if (deletions.length && !(workspaceCanvasStorage.canKeepaliveDeletions?.(deletions) ?? false)) return false;
    return true;
}

if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", (event) => {
        flushCanvasPageEdits();
        const hasPending = getFlushableWrites().length > 0 || pendingDeletions.size > 0;
        const safeUnload = canUnloadWithoutPrompt();
        if (hasPending) void commitPendingPersistNow({ keepalive: true }).catch(() => undefined);
        if (!safeUnload) {
            event.preventDefault();
            event.returnValue = "";
        }
    });
    window.addEventListener("pagehide", () => {
        void flushPendingCanvasPersist({ keepalive: true }).catch(() => undefined);
        for (const projectId of openProjectCounts.keys()) {
            postSyncMessage({ type: "project-closed", projectId, tabId });
        }
    });
}
if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
            void flushPendingCanvasPersist().catch(() => undefined);
        }
    });
}

const canvasStorage: PersistStorage<CanvasStore> = {
    getItem: async (name) => {
        const value = await workspaceCanvasStorage.getItem(name);
        const parsed = value ? (JSON.parse(value) as StorageValue<CanvasStore>) : null;
        queuedPersistState = parsed ? { projects: parsed.state.projects, deletedProjects: parsed.state.deletedProjects ?? [] } : emptyPersistedState;
        return parsed;
    },
    setItem: (_name, value) => {
        // A failed or pending read must not be replaced with the initial empty state.
        if (suppressNextPersist || !useCanvasStore.getState().hydrated) return;
        const nextState = value.state as PersistedCanvasState;
        const previous = queuedPersistState;
        queuedPersistState = nextState;
        if (previous.projects === nextState.projects && previous.deletedProjects === nextState.deletedProjects) return;
        if (!queueProjectChanges(previous, nextState)) return;
        if (!getFlushableWrites().length && !pendingDeletions.size) return;
        // Coalesce same-tick store updates (e.g. nodes + viewport flush) without adding a second debounce layer on top of page-level debouncing.
        if (!persistScheduled) {
            persistScheduled = true;
            queueMicrotask(() => {
                if (persistScheduled) void commitPendingPersistNow().catch(() => undefined);
            });
        }
    },
    removeItem: async (name) => {
        persistScheduled = false;
        if (activeWrite) await activeWrite.catch(() => undefined);
        pendingProjectWrites.clear();
        inFlightProjectWrites.clear();
        pendingDeletions.clear();
        queuedPersistState = emptyPersistedState;
        await workspaceCanvasStorage.removeItem(name);
    },
};

export const useCanvasStore = create<CanvasStore>()(
    devtools(
        persist(
            (set, get) => ({
                hydrated: false,
                hydrationError: null,
                persistError: null,
                loadErrors: [],
                conflictProjectIds: [],
                multiTabConflictProjectIds: [],
                projectReloadSeq: {},
                projects: [],
                deletedProjects: [],
                createProject: (title = i18n.t("canvas.project.untitled")) => {
                    const now = new Date().toISOString();
                    const id = nanoid();
                    const project: CanvasProject = {
                        id,
                        title,
                        createdAt: now,
                        updatedAt: now,
                        nodes: [],
                        connections: [],
                        chatSessions: [],
                        activeChatId: null,
                        backgroundMode: "lines",
                        showImageInfo: false,
                        viewport: initialViewport,
                    };
                    set((state) => ({ projects: [project, ...state.projects] }));
                    return id;
                },
                importProject: (source, allocatedId) => {
                    const now = new Date().toISOString();
                    const project: CanvasProject = {
                        id: allocatedId ?? nanoid(),
                        title: source.title || i18n.t("canvas.project.imported"),
                        createdAt: source.createdAt || now,
                        updatedAt: now,
                        nodes: source.nodes || [],
                        connections: source.connections || [],
                        chatSessions: source.chatSessions || [],
                        activeChatId: source.activeChatId || null,
                        backgroundMode: source.backgroundMode || "lines",
                        showImageInfo: source.showImageInfo || false,
                        viewport: source.viewport || initialViewport,
                    };
                    set((state) => ({ projects: [project, ...state.projects] }));
                    return project.id;
                },
                openProject: (id) => {
                    return get().projects.find((item) => item.id === id) || null;
                },
                renameProject: (id, title) =>
                    set((state) => ({
                        projects: state.projects.map((project) => (project.id === id ? { ...project, title: title.trim() || project.title, updatedAt: new Date().toISOString() } : project)),
                    })),
                deleteProjects: (ids) =>
                    set((state) => {
                        const now = new Date().toISOString();
                        const removing = new Set(ids);
                        const projects = state.projects.filter((project) => !removing.has(project.id));
                        const deletedProjects = [...state.deletedProjects.filter((item) => !removing.has(item.id)), ...ids.map((id) => ({ id, deletedAt: now }))];
                        return { projects, deletedProjects };
                    }),
                replaceProjects: (projects, deletedProjects = []) => set({ projects, deletedProjects }),
                updateProject: (id, patch) =>
                    set((state) => {
                        const existing = state.projects.find((project) => project.id === id);
                        if (!existing) return state;
                        let hasDiff = false;
                        for (const key of Object.keys(patch) as Array<keyof typeof patch>) {
                            if (existing[key] !== patch[key]) {
                                hasDiff = true;
                                break;
                            }
                        }
                        if (!hasDiff) return state;
                        return {
                            projects: state.projects.map((project) => (project.id === id ? { ...project, ...patch, updatedAt: new Date().toISOString() } : project)),
                        };
                    }),
            }),
            {
                name: CANVAS_STORE_KEY,
                storage: canvasStorage,
                partialize: (state) =>
                    ({
                        projects: state.projects,
                        deletedProjects: state.deletedProjects,
                    }) as StorageValue<CanvasStore>["state"],
                onRehydrateStorage: () => (_state, error) => {
                    if (error) {
                        console.error("Failed to load canvas projects", error);
                        const hydrationError = error instanceof Error ? error : new Error("Failed to load canvas projects", { cause: error });
                        useCanvasStore.setState({ hydrated: false, hydrationError });
                        return;
                    }
                    useCanvasStore.setState({ hydrated: true, hydrationError: null, loadErrors: workspaceCanvasStorage.getLoadErrors?.() ?? [] });
                },
            },
        ),
        { name: "CanvasStore", enabled: import.meta.env.DEV },
    ),
);

export async function refreshProjectFromWorkspace(id: string, discardDraft = false): Promise<CanvasProject | null> {
    const currentProject = () => useCanvasStore.getState().openProject(id);
    const before = currentProject();
    const endpoint = getGatewayEndpoint();
    const canApply = () => endpoint === getGatewayEndpoint() && currentProject() === before && !inFlightProjectWrites.has(id) && (discardDraft || !pendingProjectWrites.has(id)) && !pendingDeletions.has(id);
    if (!workspaceCanvasStorage.readProject) return currentProject();
    if (!canApply()) {
        if (discardDraft) throw new Error("Project changed while reloading");
        return currentProject();
    }
    const project = await workspaceCanvasStorage.readProject<CanvasProject>(id, canApply);
    if (!canApply()) {
        if (discardDraft) throw new Error("Project changed while reloading");
        return currentProject();
    }
    if (discardDraft) pendingProjectWrites.delete(id);
    withSuppressedPersist(() => {
        useCanvasStore.setState((state) => {
            const exists = state.projects.some((item) => item.id === id);
            if (!project) {
                remoteUpdatedProjects.delete(id);
                return {
                    projects: state.projects.filter((item) => item.id !== id),
                    conflictProjectIds: removeId(state.conflictProjectIds, id),
                    multiTabConflictProjectIds: computeMultiTabConflictIds(),
                };
            }
            return {
                projects: exists ? state.projects.map((item) => (item.id === id ? project : item)) : [project, ...state.projects],
            };
        });
    });
    return project;
}

export async function reloadConflictProject(id: string): Promise<CanvasProject | null> {
    if (!useCanvasStore.getState().conflictProjectIds.includes(id)) return useCanvasStore.getState().openProject(id);
    flushCanvasPageEdits();
    if (inFlightProjectWrites.has(id)) throw new Error("Project is still saving");
    const project = await refreshProjectFromWorkspace(id, true);
    remoteUpdatedProjects.delete(id);
    useCanvasStore.setState((state) => {
        const conflictProjectIds = removeId(state.conflictProjectIds, id);
        const clearPersistError = !pendingProjectWrites.size && !pendingDeletions.size && !conflictProjectIds.length;
        return {
            conflictProjectIds,
            multiTabConflictProjectIds: computeMultiTabConflictIds(),
            ...(clearPersistError ? { persistError: null } : {}),
            projectReloadSeq: { ...state.projectReloadSeq, [id]: (state.projectReloadSeq[id] ?? 0) + 1 },
        };
    });
    return project;
}

export async function overwriteConflictProject(id: string): Promise<void> {
    if (!useCanvasStore.getState().conflictProjectIds.includes(id) || inFlightProjectWrites.has(id)) return;
    flushCanvasPageEdits();
    const project = pendingProjectWrites.get(id);
    if (!project) return;
    pendingProjectWrites.delete(id);
    inFlightProjectWrites.add(id);
    try {
        await workspaceCanvasStorage.saveProject(project, { force: true });
        remoteUpdatedProjects.delete(id);
        postSyncMessage({ type: "project-saved", projectId: id, tabId });
        useCanvasStore.setState((state) => {
            const conflictProjectIds = removeId(state.conflictProjectIds, id);
            const clearPersistError = !pendingProjectWrites.size && !pendingDeletions.size && !conflictProjectIds.length;
            return {
                conflictProjectIds,
                multiTabConflictProjectIds: computeMultiTabConflictIds(),
                ...(clearPersistError ? { persistError: null } : {}),
            };
        });
    } catch (error) {
        if (!pendingProjectWrites.has(id)) pendingProjectWrites.set(id, project);
        const persistError = error instanceof Error ? error : new Error("Failed to persist canvas projects", { cause: error });
        useCanvasStore.setState({ persistError });
        throw persistError;
    } finally {
        inFlightProjectWrites.delete(id);
    }
    if (getFlushableWrites().length || pendingDeletions.size) await commitPendingPersistNow();
}

export async function readSavedCanvasProjects(): Promise<CanvasProject[]> {
    const value = await workspaceCanvasStorage.getItem(CANVAS_STORE_KEY, { syncRevisions: false });
    return value ? (JSON.parse(value) as StorageValue<PersistedCanvasState>).state.projects : [];
}

export function retryCanvasHydration() {
    if (!useCanvasStore.getState().hydrationError) return;
    useCanvasStore.setState({ hydrationError: null });
    return useCanvasStore.persist.rehydrate();
}

export function rehydrateCanvasStore() {
    useCanvasStore.setState({ hydrationError: null });
    return useCanvasStore.persist.rehydrate();
}
