import { create } from "zustand";
import { devtools, persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import i18n from "@/i18n";
import { workspaceCanvasStorage } from "@/lib/workspace-state";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";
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
let pendingPersistName = CANVAS_STORE_KEY;
let pendingVersion: number | undefined;
let pendingChanges: Array<(state: PersistedCanvasState) => PersistedCanvasState> = [];
let activeWrite: Promise<void> | null = null;
const beforeFlushListeners = new Set<() => void>();

/** Register a synchronous hook (e.g. active canvas page) to flush buffered edits into store before persist. */
export function registerCanvasBeforeFlush(listener: () => void): () => void {
    beforeFlushListeners.add(listener);
    return () => {
        beforeFlushListeners.delete(listener);
    };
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

function applyChanges<T extends { id: string }>(stored: T[], changes: Map<string, T | null>) {
    const merged = new Map(stored.map((item) => [item.id, item]));
    for (const [id, item] of changes) {
        if (item) merged.set(id, item);
        else merged.delete(id);
    }
    return [...merged.values()];
}

function queueProjectChanges(before: PersistedCanvasState, after: PersistedCanvasState) {
    const projects = changesById(before.projects, after.projects);
    const previousProjects = new Map(before.projects.map((project) => [project.id, project]));
    const deletions = changesById(before.deletedProjects, after.deletedProjects);
    if (!projects.size && !deletions.size) return false;
    pendingChanges.push((stored) => {
        const deletedProjects = applyChanges(stored.deletedProjects ?? [], deletions);
        const deletedIds = new Set(deletedProjects.map(({ id }) => id));
        const merged = new Map(stored.projects.map((project) => [project.id, project]));
        const added: CanvasProject[] = [];
        for (const [id, project] of projects) {
            if (!project || deletedIds.has(id)) {
                merged.delete(id);
                continue;
            }
            const current = merged.get(id);
            const previous = previousProjects.get(id);
            if (current && previous) {
                const fields = Object.entries(project).filter(([key, value]) => previous[key as keyof CanvasProject] !== value);
                merged.set(id, { ...current, ...Object.fromEntries(fields) });
            } else if (current) {
                merged.set(id, project);
            } else {
                added.push(project);
            }
        }
        return { projects: [...added, ...merged.values()].filter(({ id }) => !deletedIds.has(id)), deletedProjects };
    });
    return true;
}

function commitPendingPersistNow(): Promise<void> {
    persistScheduled = false;
    if (activeWrite) return pendingChanges.length ? activeWrite.then(commitPendingPersistNow) : activeWrite;
    if (!pendingChanges.length) return Promise.resolve();
    const changes = pendingChanges;
    const version = pendingVersion;
    pendingChanges = [];
    activeWrite = workspaceCanvasStorage
        .updateItem(pendingPersistName, (current) => {
            const stored = current ? (JSON.parse(current) as StorageValue<PersistedCanvasState>) : { state: emptyPersistedState };
            return JSON.stringify({ state: changes.reduce((state, apply) => apply(state), stored.state), version });
        })
        .then(() => {
            if (!pendingChanges.length && useCanvasStore.getState().persistError) useCanvasStore.setState({ persistError: null });
        })
        .catch((error: unknown) => {
            pendingChanges = [...changes, ...pendingChanges];
            const persistError = error instanceof Error ? error : new Error("Failed to persist canvas projects", { cause: error });
            useCanvasStore.setState({ persistError });
            console.error("Failed to persist canvas projects", persistError);
            throw persistError;
        })
        .finally(() => {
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
export function flushPendingCanvasPersist(): Promise<void> {
    flushCanvasPageEdits();
    return commitPendingPersistNow();
}

if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", () => {
        void flushPendingCanvasPersist().catch(() => undefined);
    });
    window.addEventListener("pagehide", () => {
        void flushPendingCanvasPersist().catch(() => undefined);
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
    setItem: (name, value) => {
        // A failed or pending read must not be replaced with the initial empty state.
        if (!useCanvasStore.getState().hydrated) return;
        const nextState = value.state as PersistedCanvasState;
        const previous = queuedPersistState;
        queuedPersistState = nextState;
        if (previous.projects === nextState.projects && previous.deletedProjects === nextState.deletedProjects) return;
        if (!queueProjectChanges(previous, nextState)) return;
        pendingPersistName = name;
        pendingVersion = value.version;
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
        pendingChanges = [];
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
                    useCanvasStore.setState({ hydrated: true, hydrationError: null });
                },
            },
        ),
        { name: "CanvasStore", enabled: import.meta.env.DEV },
    ),
);

export async function readSavedCanvasProjects(): Promise<CanvasProject[]> {
    const value = await workspaceCanvasStorage.getItem(CANVAS_STORE_KEY);
    return value ? (JSON.parse(value) as StorageValue<PersistedCanvasState>).state.projects : [];
}

export function retryCanvasHydration() {
    if (!useCanvasStore.getState().hydrationError) return;
    useCanvasStore.setState({ hydrationError: null });
    return useCanvasStore.persist.rehydrate();
}
