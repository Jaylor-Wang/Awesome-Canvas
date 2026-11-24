import { create } from "zustand";
import { devtools, persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import i18n from "@/i18n";
import { canvasIndexedDbStorage } from "@/lib/localforage-storage";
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
    projects: CanvasProject[];
    deletedProjects: CanvasDeletedProject[];
    createProject: (title?: string) => string;
    importProject: (project: Partial<CanvasProject>) => string;
    openProject: (id: string) => CanvasProject | null;
    renameProject: (id: string, title: string) => void;
    deleteProjects: (ids: string[]) => void;
    replaceProjects: (projects: CanvasProject[], deletedProjects?: CanvasDeletedProject[]) => void;
    updateProject: (id: string, patch: Partial<Pick<CanvasProject, "nodes" | "connections" | "chatSessions" | "activeChatId" | "backgroundMode" | "showImageInfo" | "viewport">>) => void;
};

const initialViewport: ViewportTransform = { x: 0, y: 0, k: 1 };
const CANVAS_STORE_KEY = "infinite-canvas:canvas_store";
type PersistedCanvasState = Pick<CanvasStore, "projects" | "deletedProjects">;
let persistScheduled = false;
let queuedPersistState: PersistedCanvasState | null = null;
let pendingPersistName: string = CANVAS_STORE_KEY;
let pendingPersistValue: StorageValue<CanvasStore> | null = null;
let lastPersistPromise: Promise<void> = Promise.resolve();
const beforeFlushListeners = new Set<() => void>();

/** Register a synchronous hook (e.g. active canvas page) to flush buffered edits into store before persist. */
export function registerCanvasBeforeFlush(listener: () => void): () => void {
    beforeFlushListeners.add(listener);
    return () => {
        beforeFlushListeners.delete(listener);
    };
}

function commitPendingPersistNow(): Promise<void> {
    persistScheduled = false;
    if (!pendingPersistValue) return lastPersistPromise;
    const keyToSave = pendingPersistName || CANVAS_STORE_KEY;
    const valueToSave = pendingPersistValue;
    pendingPersistValue = null;
    const write = canvasIndexedDbStorage.setItem(keyToSave, JSON.stringify(valueToSave));
    lastPersistPromise = write;
    void write.catch((error: unknown) => {
        if (lastPersistPromise === write && !pendingPersistValue) {
            pendingPersistName = keyToSave;
            pendingPersistValue = valueToSave;
        }
        console.error("Failed to persist canvas projects", error);
    });
    return write;
}

/** 立即刷盘所有待持久化的画布数据（同步排空页面层缓冲，并立刻启动单次落盘写入） */
export function flushPendingCanvasPersist(): Promise<void> {
    for (const listener of beforeFlushListeners) {
        try {
            listener();
        } catch {
            // Keep flushing remaining listeners and pending store state even if one hook throws.
        }
    }
    return commitPendingPersistNow();
}

if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", () => {
        void flushPendingCanvasPersist();
    });
    window.addEventListener("pagehide", () => {
        void flushPendingCanvasPersist();
    });
}
if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
            void flushPendingCanvasPersist();
        }
    });
}

const canvasStorage: PersistStorage<CanvasStore> = {
    getItem: async (name) => {
        const value = await canvasIndexedDbStorage.getItem(name);
        if (!value) return null;
        const parsed = JSON.parse(value) as StorageValue<CanvasStore>;
        queuedPersistState = parsed.state as PersistedCanvasState;
        return parsed;
    },
    setItem: (name, value) => {
        // A failed or pending read must not be replaced with the initial empty state.
        if (!useCanvasStore.getState().hydrated) return;
        const nextState = value.state as PersistedCanvasState;
        if (queuedPersistState && queuedPersistState.projects === nextState.projects && queuedPersistState.deletedProjects === nextState.deletedProjects) return;
        queuedPersistState = nextState;
        pendingPersistName = name;
        pendingPersistValue = value;
        // Coalesce same-tick store updates (e.g. nodes + viewport flush) without adding a second debounce layer on top of page-level debouncing.
        if (!persistScheduled) {
            persistScheduled = true;
            queueMicrotask(() => {
                if (persistScheduled) void commitPendingPersistNow();
            });
        }
    },
    removeItem: (name) => {
        persistScheduled = false;
        pendingPersistValue = null;
        queuedPersistState = null;
        const removal = canvasIndexedDbStorage.removeItem(name);
        lastPersistPromise = removal;
        return removal;
    },
};

export const useCanvasStore = create<CanvasStore>()(
    devtools(
        persist(
            (set, get) => ({
                hydrated: false,
                hydrationError: null,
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
                importProject: (source) => {
                    const now = new Date().toISOString();
                    const project: CanvasProject = {
                        id: nanoid(),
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

export function retryCanvasHydration() {
    if (!useCanvasStore.getState().hydrationError) return;
    useCanvasStore.setState({ hydrationError: null });
    return useCanvasStore.persist.rehydrate();
}
