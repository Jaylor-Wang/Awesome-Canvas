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
        type: "image",
        title: "电影质感人像",
        prompt: "Cinematic portrait, 85mm lens, natural soft lighting, photorealistic, intricate facial details, 8k resolution, shallow depth of field, film grain",
        tags: ["人像", "写实", "电影感"],
    },
    {
        type: "image",
        title: "赛博朋克夜景",
        prompt: "Futuristic cyberpunk city at night, rain-slicked streets, glowing neon signs, holographic advertisements, flying cars, cinematic atmosphere, octane render, 8k",
        tags: ["科幻", "场景", "夜景"],
    },
    {
        type: "image",
        title: "商业产品摄影",
        prompt: "Minimalist commercial product photography, studio clean lighting, soft shadows, pristine white background, premium textures, aesthetic composition, high resolution",
        tags: ["产品", "电商", "极简"],
    },
    {
        type: "image",
        title: "唯美动漫场景",
        prompt: "Makoto Shinkai style anime landscape, vibrant cloudscape, dramatic golden hour sunbeams, lush green rolling hills, breathtaking view, masterwork",
        tags: ["动漫", "插画", "风景"],
    },
    {
        type: "video",
        title: "航拍慢速推镜",
        prompt: "Cinematic drone shot flying forward slowly over majestic mountain range covered in morning mist, golden hour sunlight, 4k ultra realistic, smooth camera motion",
        tags: ["航拍", "自然", "推镜"],
    },
    {
        type: "video",
        title: "慢动作情绪特写",
        prompt: "Slow motion cinematic portrait, gentle breeze moving hair, warm sunset backlight bokeh, 35mm film grain, 120fps smooth motion, emotional atmosphere",
        tags: ["人物", "慢动作", "电影感"],
    },
    {
        type: "video",
        title: "科幻光速穿梭",
        prompt: "First-person perspective hyperspace travel through a futuristic neon cyberspace tunnel, light speed trails, seamless camera movement, glowing cyber aesthetic",
        tags: ["科幻", "穿梭", "特效"],
    },
    {
        type: "video",
        title: "花卉绽放延时",
        prompt: "Macro timelapse of an exotic orchid flower blooming, morning dewdrops glistening under soft sunlight, slow subtle camera rotation, high definition",
        tags: ["微距", "延时", "植物"],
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
