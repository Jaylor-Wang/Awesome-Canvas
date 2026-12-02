import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";
import { nanoid } from "nanoid";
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
    templates: PromptTemplate[];
    addTemplate: (item: Omit<PromptTemplate, "id" | "createdAt" | "updatedAt">) => PromptTemplate;
    updateTemplate: (id: string, patch: Partial<Omit<PromptTemplate, "id" | "createdAt">>) => void;
    removeTemplate: (id: string) => void;
    resetToDefaults: () => void;
};

const PROMPT_TEMPLATE_STORE_KEY = "infinite-canvas:prompt_template_store";

const templateStorage: PersistStorage<PromptTemplateStore> = {
    getItem: async (name) => {
        const value = await workspaceRecordStorage.getItem(name);
        if (!value) return null;
        try {
            return JSON.parse(value) as StorageValue<PromptTemplateStore>;
        } catch {
            return null;
        }
    },
    setItem: (name, value) => {
        if (usePromptTemplateStore.getState().hydrated) return workspaceRecordStorage.setItem(name, JSON.stringify(value)).catch((error: unknown) => console.error("Failed to save prompt templates", error));
    },
    removeItem: (name) => workspaceRecordStorage.removeItem(name),
};

export const usePromptTemplateStore = create<PromptTemplateStore>()(
    persist(
        (set) => ({
            hydrated: false,
            templates: createDefaultTemplates(),
            addTemplate: (item) => {
                const now = new Date().toISOString();
                const newTpl: PromptTemplate = {
                    ...item,
                    id: `tpl-${nanoid(8)}`,
                    createdAt: now,
                    updatedAt: now,
                };
                set((state) => ({ templates: [newTpl, ...state.templates] }));
                return newTpl;
            },
            updateTemplate: (id, patch) => {
                set((state) => ({
                    templates: state.templates.map((tpl) => (tpl.id === id ? { ...tpl, ...patch, updatedAt: new Date().toISOString() } : tpl)),
                }));
            },
            removeTemplate: (id) => {
                set((state) => ({
                    templates: state.templates.filter((tpl) => tpl.id !== id),
                }));
            },
            resetToDefaults: () => {
                set({ templates: createDefaultTemplates() });
            },
        }),
        {
            name: PROMPT_TEMPLATE_STORE_KEY,
            storage: templateStorage,
            partialize: (state) => ({ templates: state.templates }) as StorageValue<PromptTemplateStore>["state"],
            onRehydrateStorage: () => (state) => {
                if (state) {
                    state.hydrated = true;
                    if (!state.templates || state.templates.length === 0) {
                        state.templates = createDefaultTemplates();
                    }
                }
            },
        },
    ),
);
