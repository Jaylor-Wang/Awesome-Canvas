import { create } from "zustand";
import { devtools, persist } from "zustand/middleware";
import { type ModelCapability, type ModelChannel, type ChannelModel, guessCapability, resolveModelChannel, modelOptionName, modelOptionsFromChannels } from "./use-channel-store";

export type ReasoningEffort = "auto" | "low" | "medium" | "high" | "xhigh";

export type ModelConfigState = {
    model: string;
    imageModel: string;
    videoModel: string;
    textModel: string;
    audioModel: string;
    audioVoice: string;
    audioFormat: string;
    audioSpeed: string;
    audioInstructions: string;
    videoSeconds: string;
    vquality: string;
    videoGenerateAudio: string;
    videoWatermark: string;
    videoMode: string;
    systemPrompt: string;
    reasoningEffort: ReasoningEffort;
    models: string[];
    quality: string;
    size: string;
    background: string;
    count: string;
    canvasImageCount: string;
};

export const defaultModelConfig: ModelConfigState = {
    model: "default::gpt-image-2",
    imageModel: "default::gpt-image-2",
    videoModel: "default::grok-imagine-video",
    textModel: "default::gpt-5.5",
    audioModel: "default::gpt-4o-mini-tts",
    audioVoice: "alloy",
    audioFormat: "mp3",
    audioSpeed: "1",
    audioInstructions: "",
    videoSeconds: "6",
    vquality: "720",
    videoGenerateAudio: "true",
    videoWatermark: "false",
    videoMode: "frames",
    systemPrompt: "",
    reasoningEffort: "auto",
    models: ["default::gpt-5.5", "default::gpt-image-2", "default::grok-imagine-video", "default::gpt-4o-mini-tts"],
    quality: "auto",
    size: "16:9",
    background: "",
    count: "1",
    canvasImageCount: "1",
};

export const MODEL_STORE_KEY = "infinite-canvas:model_config_store";

export type ModelStore = ModelConfigState & {
    updateModelConfig: <K extends keyof ModelConfigState>(key: K, value: ModelConfigState[K]) => void;
    setModelConfig: (partial: Partial<ModelConfigState>) => void;
};

export function boolConfig(value: string, fallback: boolean) {
    return value ? value === "true" : fallback;
}

export function findChannelModel(channels: ModelChannel[], value: string): { channel: ModelChannel; model: ChannelModel } | null {
    const channel = resolveModelChannel(channels, value);
    const targetName = modelOptionName(value);
    const model = channel.models.find((item) => item.name === targetName);
    if (!model) return null;
    return { channel, model };
}

export function modelCapabilityOf(channels: ModelChannel[], value: string): ModelCapability | undefined {
    return findChannelModel(channels, value)?.model.capability || guessCapability(modelOptionName(value));
}

export function modelMatchesCapability(channels: ModelChannel[], value: string, capability?: ModelCapability) {
    if (!capability) return true;
    return modelCapabilityOf(channels, value) === capability;
}

export function resolveModelForCapability(channels: ModelChannel[], currentModel: string | undefined, capability: ModelCapability) {
    if (currentModel && modelMatchesCapability(channels, currentModel, capability)) {
        return currentModel;
    }
    const candidates = selectableModelsByCapability(channels, capability);
    return candidates[0] || currentModel || "";
}

export function selectableModelsByCapability(channels: ModelChannel[], capability?: ModelCapability) {
    const allModels = modelOptionsFromChannels(channels);
    if (!capability) return allModels;
    return allModels.filter((item) => modelMatchesCapability(channels, item, capability));
}

export function resolveModelScript(channels: ModelChannel[], value: string) {
    return findChannelModel(channels, value)?.model.script?.trim() || "";
}

export function isAiConfigReady(channels: ModelChannel[], model: string) {
    const channel = resolveModelChannel(channels, model);
    return Boolean(model.trim() && channel.baseUrl.trim() && channel.apiKey.trim());
}

export const useModelStore = create<ModelStore>()(
    devtools(
        persist(
            (set) => ({
                ...defaultModelConfig,
                updateModelConfig: (key, value) =>
                    set((state) => ({
                        ...state,
                        [key]: value,
                    })),
                setModelConfig: (partial) =>
                    set((state) => ({
                        ...state,
                        ...partial,
                    })),
            }),
            {
                name: MODEL_STORE_KEY,
                merge: (persisted, current) => {
                    const persistedState = (persisted || {}) as Partial<ModelConfigState>;
                    return {
                        ...current,
                        ...persistedState,
                        imageModel: persistedState.imageModel || persistedState.model || current.imageModel,
                        textModel: persistedState.textModel || persistedState.model || current.textModel,
                        audioModel: persistedState.audioModel || current.audioModel,
                        videoModel: persistedState.videoModel || current.videoModel,
                        reasoningEffort: persistedState.reasoningEffort || "auto",
                        videoMode: persistedState.videoMode === "reference" ? "reference" : "frames",
                        size: !persistedState.size || persistedState.size === "1:1" ? current.size : persistedState.size,
                        canvasImageCount: !persistedState.canvasImageCount || persistedState.canvasImageCount === "3" ? current.canvasImageCount : persistedState.canvasImageCount,
                    };
                },
            },
        ),
        { name: "ModelStore", enabled: import.meta.env.DEV },
    ),
);
