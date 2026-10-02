import { create } from "zustand";
import { devtools, persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import i18n from "@/i18n";
import { localForageStorage } from "@/lib/localforage-storage";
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
let saveTimer: number | undefined = undefined;
let queuedPersistState: PersistedCanvasState | null = null;
let pendingPersistValue: StorageValue<CanvasStore> | null = null;

/** 立即刷盘所有待持久化的画布数据 */
export function flushPendingCanvasPersist() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (pendingPersistValue) {
        const valueToSave = pendingPersistValue;
        pendingPersistValue = null;
        void localForageStorage.setItem(CANVAS_STORE_KEY, JSON.stringify(valueToSave));
    }
}

if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", flushPendingCanvasPersist);
}

const canvasStorage: PersistStorage<CanvasStore> = {
    getItem: async (name) => {
        const value = await localForageStorage.getItem(name);
        if (!value) return null;
        const parsed = JSON.parse(value) as StorageValue<CanvasStore>;
        queuedPersistState = parsed.state as PersistedCanvasState;
        return parsed;
    },
    setItem: (name, value) => {
        const nextState = value.state as PersistedCanvasState;
        if (queuedPersistState && queuedPersistState.projects === nextState.projects && queuedPersistState.deletedProjects === nextState.deletedProjects) return;
        queuedPersistState = nextState;
        pendingPersistValue = value;
        clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
            saveTimer = undefined;
            pendingPersistValue = null;
            void localForageStorage.setItem(name, JSON.stringify(value));
        }, 400);
    },
    removeItem: (name) => {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        pendingPersistValue = null;
        return localForageStorage.removeItem(name);
    },
};

export const useCanvasStore = create<CanvasStore>()(
    devtools(
        persist(
            (set, get) => ({
                hydrated: false,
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
                onRehydrateStorage: () => () => {
                    useCanvasStore.setState({ hydrated: true });
                },
            },
        ),
        { name: "CanvasStore", enabled: import.meta.env.DEV },
    ),
);
