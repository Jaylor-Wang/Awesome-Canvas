import { create } from "zustand";
import { persist } from "zustand/middleware";
import { nanoid } from "nanoid";
import i18n from "@/i18n";

export type ApiCallFormat = "openai" | "gemini";
export type ModelCapability = "image" | "video" | "text" | "audio";

export type ChannelModel = {
    name: string;
    capability?: ModelCapability;
    script?: string;
};

export type ModelChannel = {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    models: ChannelModel[];
};

export type ChannelCredentialsImportResult = {
    status: "created" | "updated" | "missing-base-url" | "invalid-base-url";
    channelName?: string;
};

export const CHANNEL_MODEL_SEPARATOR = "::";
export const OPENAI_BASE_URL = "https://api.openai.com";
export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
export const CHANNEL_STORE_KEY = "infinite-canvas:channel_config_store";

const VIDEO_KEYWORDS = ["video", "sora", "veo", "kling", "wan", "hailuo"];
const AUDIO_KEYWORDS = ["audio", "tts", "speech", "voice", "music", "sound"];
const IMAGE_KEYWORDS = ["seedream", "gpt-image", "image", "dall-e", "dalle", "imagen", "flux", "sdxl", "stable-diffusion", "midjourney"];

export function guessCapability(name: string): ModelCapability {
    const lower = name.toLowerCase();
    if (VIDEO_KEYWORDS.some((kw) => lower.includes(kw))) return "video";
    if (AUDIO_KEYWORDS.some((kw) => lower.includes(kw))) return "audio";
    if (IMAGE_KEYWORDS.some((kw) => lower.includes(kw))) return "image";
    return "text";
}

export function defaultBaseUrlForApiFormat(apiFormat: ApiCallFormat) {
    if (apiFormat === "gemini") return GEMINI_BASE_URL;
    return OPENAI_BASE_URL;
}

export function normalizeApiFormat(apiFormat: unknown): ApiCallFormat {
    return apiFormat === "gemini" ? apiFormat : "openai";
}

export function normalizeChannelModels(models: Array<string | ChannelModel> | undefined): ChannelModel[] {
    const seen = new Set<string>();
    const result: ChannelModel[] = [];
    for (const item of models || []) {
        const name = (typeof item === "string" ? item : item?.name || "").trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const capability = typeof item === "string" ? guessCapability(name) : item.capability || guessCapability(name);
        const script = typeof item === "string" ? undefined : item.script?.trim() || undefined;
        result.push({ name, capability, script });
    }
    return result;
}

export function createModelChannel(channel?: Partial<ModelChannel>): ModelChannel {
    const apiFormat = normalizeApiFormat(channel?.apiFormat);
    return {
        id: channel?.id?.trim() || nanoid(),
        name: channel?.name?.trim() || i18n.t("config.channels.newName"),
        baseUrl: channel?.baseUrl?.trim() || defaultBaseUrlForApiFormat(apiFormat),
        apiKey: channel?.apiKey || "",
        apiFormat,
        models: normalizeChannelModels(channel?.models),
    };
}

export const defaultChannels: ModelChannel[] = [
    {
        id: "default",
        name: i18n.t("config.channels.defaultName"),
        baseUrl: OPENAI_BASE_URL,
        apiKey: "",
        apiFormat: "openai",
        models: [
            { name: "gpt-5.5", capability: "text" },
            { name: "gpt-image-2", capability: "image" },
            { name: "grok-imagine-video", capability: "video" },
            { name: "gpt-4o-mini-tts", capability: "audio" },
        ],
    },
];

export function encodeChannelModel(channelId: string, model: string) {
    return `${channelId}${CHANNEL_MODEL_SEPARATOR}${model.trim()}`;
}

export function isChannelModelValue(value: string) {
    return value.includes(CHANNEL_MODEL_SEPARATOR);
}

export function decodeChannelModel(value: string) {
    const index = value.indexOf(CHANNEL_MODEL_SEPARATOR);
    if (index < 0) return null;
    return { channelId: value.slice(0, index), model: value.slice(index + CHANNEL_MODEL_SEPARATOR.length) };
}

export function modelOptionName(value: string) {
    return decodeChannelModel(value)?.model || value;
}

function uniqueModelOptions(models: string[]) {
    return Array.from(new Set((models || []).map((model) => model.trim()).filter(Boolean)));
}

export function modelOptionsFromChannels(channels: ModelChannel[]) {
    return uniqueModelOptions(channels.flatMap((channel) => channel.models.map((model) => encodeChannelModel(channel.id, model.name))));
}

export function normalizeModelOptionValue(value: string | undefined, channels: ModelChannel[]) {
    const model = (value || "").trim();
    if (!model) return "";
    const decoded = decodeChannelModel(model);
    if (decoded) {
        const channel = channels.find((item) => item.id === decoded.channelId);
        return channel?.models.some((item) => item.name === decoded.model) ? model : "";
    }
    const channel = channels.find((item) => item.models.some((entry) => entry.name === model)) || channels[0];
    return channel?.models.some((item) => item.name === model) ? encodeChannelModel(channel.id, model) : model;
}

export function modelOptionLabel(channels: ModelChannel[], value: string) {
    const decoded = decodeChannelModel(value);
    if (!decoded) return value;
    const channel = channels.find((item) => item.id === decoded.channelId);
    return channel ? `${decoded.model}（${channel.name}）` : decoded.model;
}

export function resolveModelChannel(channels: ModelChannel[], value: string): ModelChannel {
    const decoded = decodeChannelModel(value);
    const model = decoded?.model || value;
    const matched = decoded ? channels.find((channel) => channel.id === decoded.channelId) : channels.find((channel) => channel.models.some((item) => item.name === model));
    return (
        matched ||
        channels[0] ||
        createModelChannel({
            id: "default",
            name: i18n.t("config.channels.defaultName"),
            baseUrl: OPENAI_BASE_URL,
            apiKey: "",
            apiFormat: "openai",
            models: [],
        })
    );
}

function isHttpBaseUrl(baseUrl: string) {
    try {
        const url = new URL(baseUrl);
        return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
    } catch {
        return false;
    }
}

function normalizeImportedBaseUrl(baseUrl: string) {
    const url = new URL(baseUrl.trim());
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
}

function stripTrailingApiVersion(baseUrl: string) {
    return baseUrl.replace(/\/v1$/i, "");
}

function normalizedBaseUrlKey(baseUrl: string) {
    try {
        return stripTrailingApiVersion(normalizeImportedBaseUrl(baseUrl));
    } catch {
        return stripTrailingApiVersion(baseUrl.trim().replace(/\/+$/, ""));
    }
}

function importedChannelName(baseUrl: string) {
    const hostname = new URL(baseUrl).hostname;
    return hostname.replace(/^(?:www|api)\./i, "") || i18n.t("config.channels.newName");
}

export function upsertChannelCredentials(channels: ModelChannel[], input: { baseUrl?: string | null; apiKey?: string | null }): { result: ChannelCredentialsImportResult; channels: ModelChannel[] } {
    const rawBaseUrl = input.baseUrl?.trim() || "";
    if (!rawBaseUrl) return { result: { status: "missing-base-url" }, channels };
    if (!isHttpBaseUrl(rawBaseUrl)) return { result: { status: "invalid-base-url" }, channels };

    const baseUrl = normalizeImportedBaseUrl(rawBaseUrl);
    const apiKey = input.apiKey?.trim() || "";
    const matchingIndex = channels.findIndex((channel) => normalizedBaseUrlKey(channel.baseUrl) === normalizedBaseUrlKey(baseUrl));

    if (matchingIndex >= 0) {
        const existing = channels[matchingIndex];
        if (!existing) return { result: { status: "missing-base-url" }, channels };
        if (existing.baseUrl === baseUrl && (!apiKey || existing.apiKey === apiKey)) {
            return { result: { status: "updated", channelName: existing.name }, channels };
        }
        const updated: ModelChannel = { ...existing, baseUrl, ...(apiKey ? { apiKey } : {}) };
        const updatedChannels = channels.map((channel, index) => (index === matchingIndex ? updated : channel));
        return { result: { status: "updated", channelName: existing.name }, channels: updatedChannels };
    }

    const channel = createModelChannel({
        name: importedChannelName(baseUrl),
        baseUrl,
        apiKey,
        apiFormat: "openai",
        models: [],
    });
    return { result: { status: "created", channelName: channel.name }, channels: [...channels, channel] };
}

export type ChannelStore = {
    channels: ModelChannel[];
    channelMode: "remote" | "local";
    setChannels: (channels: ModelChannel[] | ((prev: ModelChannel[]) => ModelChannel[])) => void;
    addChannel: (channel: ModelChannel) => void;
    updateChannel: (id: string, channel: Partial<ModelChannel>) => void;
    removeChannel: (id: string) => void;
    importChannelCredentials: (input: { baseUrl?: string | null; apiKey?: string | null }) => ChannelCredentialsImportResult;
};

export const useChannelStore = create<ChannelStore>()(
    persist(
        (set, get) => ({
            channels: defaultChannels,
            channelMode: "local",
            setChannels: (updater) =>
                set((state) => ({
                    channels: typeof updater === "function" ? updater(state.channels) : updater,
                })),
            addChannel: (channel) => set((state) => ({ channels: [...state.channels, channel] })),
            updateChannel: (id, partial) =>
                set((state) => ({
                    channels: state.channels.map((ch) => (ch.id === id ? { ...ch, ...partial } : ch)),
                })),
            removeChannel: (id) =>
                set((state) => ({
                    channels: state.channels.filter((ch) => ch.id !== id),
                })),
            importChannelCredentials: (input) => {
                const current = get().channels;
                const { result, channels } = upsertChannelCredentials(current, input);
                if (channels !== current) {
                    set({ channels });
                }
                return result;
            },
        }),
        {
            name: CHANNEL_STORE_KEY,
            merge: (persisted, current) => {
                const persistedState = (persisted || {}) as Partial<ChannelStore>;
                const rawChannels = Array.isArray(persistedState.channels) ? persistedState.channels : current.channels;
                const channels = rawChannels.map((channel, index) =>
                    createModelChannel({
                        ...channel,
                        id: channel?.id || (index === 0 ? "default" : nanoid()),
                        name: channel?.name || (index === 0 ? i18n.t("config.channels.defaultName") : i18n.t("config.channels.newName")),
                        baseUrl: channel?.baseUrl || OPENAI_BASE_URL,
                        apiKey: channel?.apiKey || "",
                        apiFormat: normalizeApiFormat(channel?.apiFormat),
                        models: normalizeChannelModels(channel?.models),
                    }),
                );
                return {
                    ...current,
                    channelMode: "local",
                    channels,
                };
            },
        },
    ),
);
