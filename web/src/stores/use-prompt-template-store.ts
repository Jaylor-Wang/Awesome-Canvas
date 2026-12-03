import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";
import { nanoid } from "nanoid";
import i18n from "@/i18n";
import { workspaceRecordStorage } from "@/lib/workspace-state";

export type PromptTemplateType = "image" | "video";

export type PromptTemplate = {
    id: string;
    type: PromptTemplateType;
    title: string;
    prompt: string;
    tags?: string[];
    createdAt: string;
    updatedAt: string;
};

export const DEFAULT_PROMPT_TEMPLATES: Omit<PromptTemplate, "id" | "createdAt" | "updatedAt">[] = [
    {
        type: "video",
        title: "图生视频",
        prompt: [
            "【参考素材说明】图1=，图2=，图3=，图4=。",
            "【全局锁定】画面风格和类型：电影质感，最佳光影。全程人物自然表演，人物无穿模。全程禁止出现字幕，禁止角色变脸、变装、形象突变。全程无背景音乐、无BGM！严格按照分镜脚本生成！",
            "【分镜脚本】",
        ].join("\n"),
        tags: [],
    },
    {
        type: "image",
        title: "人物资产图生图",
        prompt: "All details of the original image remain unchanged (especially the character's appearance).\nOnly the clothing and styling are modified:",
        tags: [],
    },
    {
        type: "image",
        title: "人物资产文生图",
        prompt: [
            "Create a character concept design sheet.",
            "Composition and Layout (Single wide canvas split horizontally from left to right):",
            "- Left section (occupies 1/3 of the width): Detailed frontal bust shot with clear facial features",
            "- Right section (occupies 2/3 of the width): Full-body orthographic turnaround sheet featuring the exact same character in a standing neutral A-pose (arms slightly away from the torso), neatly arranged in sequence from left to right:",
            "1. Front full-body view",
            "2. Side profile full-body view",
            "3. Rear full-body view",
            "Important for the right section only: all three full-body views have a completely smooth, featureless blank ovoid head with uninterrupted skin, devoid of any eyes, eyebrows, nose, mouth, or ears.",
            "Visual Style & Lighting:",
            "Unreal Engine 5 Render, Subsurface Scattering Skin, Ray Tracing, Hyperrealistic, Photorealistic, Professional Photography, Even Studio Lighting",
            "Constraints:",
            "- Seamless, solid pure white background.",
            "- Clean professional concept art: NO text, NO labels, NO dimension lines or arrows, NO watermarks.",
            "- Strict consistency in costume, proportions, silhouette, materials, and hairstyle across the left bust portrait and all three right-side full-body views.",
            "Subject:",
        ].join("\n"),
        tags: [],
    },
];

export function createDefaultTemplates(): PromptTemplate[] {
    const now = new Date().toISOString();
    return DEFAULT_PROMPT_TEMPLATES.map((tpl) => ({
        ...tpl,
        id: `tpl-${nanoid(8)}`,
        createdAt: now,
        updatedAt: now,
    }));
}

type PromptTemplateStore = {
    hydrated: boolean;
    hydrationError: Error | null;
    persistError: Error | null;
    initialized: boolean;
    templates: PromptTemplate[];
    addTemplate: (item: Omit<PromptTemplate, "id" | "createdAt" | "updatedAt">) => PromptTemplate;
    updateTemplate: (id: string, patch: Partial<Omit<PromptTemplate, "id" | "createdAt">>) => void;
    removeTemplate: (id: string) => void;
    resetToDefaults: () => void;
};

type PersistedPromptTemplates = Pick<PromptTemplateStore, "templates" | "initialized">;

const PROMPT_TEMPLATE_STORE_KEY = "infinite-canvas:prompt_template_store";
let lastTemplates: PromptTemplate[] | undefined;
let pendingTemplateWrite: Promise<void> = Promise.resolve();
let templateWriteInFlight = false;

function assertTemplatesReady(state: PromptTemplateStore) {
    if (!state.hydrated) throw new Error(i18n.t(state.hydrationError ? "templates.storageLoadFailed" : "templates.storageLoading"));
}

function persistTemplates(name: string, value: StorageValue<PersistedPromptTemplates>) {
    const write = Promise.resolve(workspaceRecordStorage.setItem(name, JSON.stringify(value)))
        .then(
            () => {
                if (pendingTemplateWrite === write) usePromptTemplateStore.setState({ persistError: null });
            },
            (error: unknown) => {
                const persistError = error instanceof Error ? error : new Error("Failed to save prompt templates", { cause: error });
                console.error("Failed to save prompt templates", persistError);
                if (pendingTemplateWrite === write) usePromptTemplateStore.setState({ persistError });
                throw persistError;
            },
        )
        .finally(() => {
            if (pendingTemplateWrite === write) templateWriteInFlight = false;
        });
    templateWriteInFlight = true;
    pendingTemplateWrite = write;
    return write;
}

export function flushPromptTemplates() {
    return pendingTemplateWrite;
}

export function retryPromptTemplateHydration() {
    if (!usePromptTemplateStore.getState().hydrationError) return;
    usePromptTemplateStore.setState({ hydrationError: null });
    return usePromptTemplateStore.persist.rehydrate();
}

export function rehydratePromptTemplateStore() {
    usePromptTemplateStore.setState({ hydrationError: null, initialized: false });
    return usePromptTemplateStore.persist.rehydrate();
}

export function retryPromptTemplatePersist() {
    const state = usePromptTemplateStore.getState();
    if (!state.hydrated) return Promise.resolve();
    return persistTemplates(PROMPT_TEMPLATE_STORE_KEY, {
        state: { templates: state.templates, initialized: true },
        version: 0,
    });
}

const templateStorage: PersistStorage<PromptTemplateStore> = {
    getItem: async (name) => {
        const value = await workspaceRecordStorage.getItem(name);
        if (value === null) return null;
        const parsed = JSON.parse(value) as StorageValue<PersistedPromptTemplates>;
        if (!Array.isArray(parsed?.state?.templates)) throw new Error("Invalid prompt templates");
        return {
            ...parsed,
            state: { templates: parsed.state.templates, initialized: true } as PromptTemplateStore,
        };
    },
    setItem: (name, value) => {
        if (!usePromptTemplateStore.getState().hydrated || value.state.templates === lastTemplates) return;
        lastTemplates = value.state.templates;
        void persistTemplates(name, { state: { templates: value.state.templates, initialized: true }, version: value.version ?? 0 }).catch(() => undefined);
    },
    removeItem: (name) => workspaceRecordStorage.removeItem(name),
};

export const usePromptTemplateStore = create<PromptTemplateStore>()(
    persist(
        (set, get) => ({
            hydrated: false,
            hydrationError: null,
            persistError: null,
            initialized: false,
            templates: [],
            addTemplate: (item) => {
                assertTemplatesReady(get());
                const now = new Date().toISOString();
                const newTpl: PromptTemplate = {
                    ...item,
                    id: `tpl-${nanoid(8)}`,
                    createdAt: now,
                    updatedAt: now,
                };
                set((state) => ({ templates: [newTpl, ...state.templates], initialized: true }));
                return newTpl;
            },
            updateTemplate: (id, patch) => {
                assertTemplatesReady(get());
                set((state) => ({
                    templates: state.templates.map((tpl) => (tpl.id === id ? { ...tpl, ...patch, updatedAt: new Date().toISOString() } : tpl)),
                    initialized: true,
                }));
            },
            removeTemplate: (id) => {
                assertTemplatesReady(get());
                set((state) => ({
                    templates: state.templates.filter((tpl) => tpl.id !== id),
                    initialized: true,
                }));
            },
            resetToDefaults: () => {
                assertTemplatesReady(get());
                set({ templates: createDefaultTemplates(), initialized: true });
            },
        }),
        {
            name: PROMPT_TEMPLATE_STORE_KEY,
            storage: templateStorage,
            partialize: (state) => ({ templates: state.templates, initialized: state.initialized }) as StorageValue<PromptTemplateStore>["state"],
            merge: (saved, current) => {
                const persisted = saved as Partial<PersistedPromptTemplates> | undefined;
                if (!persisted) return current;
                return {
                    ...current,
                    templates: persisted.templates ?? current.templates,
                    initialized: persisted.initialized ?? true,
                };
            },
            onRehydrateStorage: () => (state, error) => {
                if (!state) {
                    const hydrationError = error instanceof Error ? error : new Error("Failed to load prompt templates", { cause: error });
                    console.error("Failed to load prompt templates", hydrationError);
                    usePromptTemplateStore.setState({ hydrated: false, hydrationError });
                    return;
                }
                const templates = state.initialized ? state.templates : createDefaultTemplates();
                lastTemplates = templates;
                usePromptTemplateStore.setState({ hydrated: true, hydrationError: null, initialized: true, templates });
            },
        },
    ),
);

if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", (event) => {
        if (templateWriteInFlight || usePromptTemplateStore.getState().persistError) {
            event.preventDefault();
            event.returnValue = "";
        }
    });
}
