import { saveAs } from "file-saver";

import i18n from "@/i18n";
import { createPromptSource, DEFAULT_PROMPT_SOURCES, type PromptSource } from "@/services/api/prompt-source-presets";
import { createModelChannel, defaultChannels, normalizeApiFormat, useChannelStore, type ModelChannel } from "@/stores/use-channel-store";
import { useConfigStore, type AiConfig, type WebdavSyncConfig } from "@/stores/use-config-store";
import { defaultModelConfig, useModelStore, type ModelConfigState, type ReasoningEffort } from "@/stores/use-model-store";
import { DEFAULT_LOCAL_PROXY_URL, useProxyStore } from "@/stores/use-proxy-store";
import { usePromptSourceStore, type PromptSourceSchedule } from "@/stores/use-prompt-source-store";
import { defaultWebdavSyncConfig, useWebdavStore } from "@/stores/use-webdav-store";

type AppConfigFile = {
    app: "awesome-canvas" | "infinite-canvas";
    version: 1;
    exportedAt: string;
    config: AiConfig;
    webdav: WebdavSyncConfig;
    promptSources: {
        sources: PromptSource[];
        schedule: PromptSourceSchedule;
    };
};

export type ImportAppConfigOptions = {
    /** Called before importing when any channel model contains a custom JS execution script. Return false to cancel. */
    confirmScripts?: (scriptModels: string[]) => Promise<boolean> | boolean;
};

const VALID_REASONING_EFFORTS = new Set<ReasoningEffort>(["auto", "low", "medium", "high", "xhigh"]);
const STRING_MODEL_KEYS = [
    "model",
    "imageModel",
    "videoModel",
    "textModel",
    "audioModel",
    "audioVoice",
    "audioFormat",
    "audioSpeed",
    "audioInstructions",
    "videoSeconds",
    "vquality",
    "videoGenerateAudio",
    "videoWatermark",
    "videoMode",
    "systemPrompt",
    "quality",
    "size",
    "background",
    "count",
    "canvasImageCount",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeImportedChannels(rawConfig: Record<string, unknown>): ModelChannel[] {
    if (Array.isArray(rawConfig.channels) && rawConfig.channels.length > 0) {
        return rawConfig.channels.filter((item): item is Partial<ModelChannel> => isRecord(item)).map((channel) => createModelChannel(channel));
    }
    if (typeof rawConfig.baseUrl === "string" || typeof rawConfig.apiKey === "string") {
        return [
            createModelChannel({
                id: "default",
                baseUrl: typeof rawConfig.baseUrl === "string" ? rawConfig.baseUrl : undefined,
                apiKey: typeof rawConfig.apiKey === "string" ? rawConfig.apiKey : "",
                apiFormat: normalizeApiFormat(rawConfig.apiFormat),
                models: defaultChannels[0]?.models || [],
            }),
        ];
    }
    return defaultChannels;
}

function normalizeImportedModelConfig(rawConfig: Record<string, unknown>): ModelConfigState {
    const next: ModelConfigState = { ...defaultModelConfig };
    for (const key of STRING_MODEL_KEYS) {
        const value = rawConfig[key];
        if (typeof value === "string") {
            next[key] = value;
        }
    }
    if (typeof rawConfig.reasoningEffort === "string" && VALID_REASONING_EFFORTS.has(rawConfig.reasoningEffort as ReasoningEffort)) {
        next.reasoningEffort = rawConfig.reasoningEffort as ReasoningEffort;
    }
    if (Array.isArray(rawConfig.models)) {
        next.models = rawConfig.models.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
    }
    return next;
}

function normalizeImportedWebdav(rawWebdav: Record<string, unknown>): WebdavSyncConfig {
    return {
        url: typeof rawWebdav.url === "string" ? rawWebdav.url : defaultWebdavSyncConfig.url,
        username: typeof rawWebdav.username === "string" ? rawWebdav.username : defaultWebdavSyncConfig.username,
        password: typeof rawWebdav.password === "string" ? rawWebdav.password : defaultWebdavSyncConfig.password,
        directory: typeof rawWebdav.directory === "string" ? rawWebdav.directory : defaultWebdavSyncConfig.directory,
        lastSyncedAt: typeof rawWebdav.lastSyncedAt === "string" ? rawWebdav.lastSyncedAt : defaultWebdavSyncConfig.lastSyncedAt,
    };
}

function normalizeImportedPromptSources(rawPromptSources: Record<string, unknown>): {
    sources: PromptSource[];
    schedule: PromptSourceSchedule;
} {
    const rawSources = Array.isArray(rawPromptSources.sources) ? rawPromptSources.sources.filter((item): item is Partial<PromptSource> => isRecord(item)) : [];
    const enabledById = new Map<string, boolean>();
    for (const source of rawSources) {
        if (typeof source.id === "string" && typeof source.enabled === "boolean") {
            enabledById.set(source.id, source.enabled);
        }
    }
    const builtIn = DEFAULT_PROMPT_SOURCES.map((source) => ({
        ...source,
        enabled: enabledById.get(source.id) ?? source.enabled,
    }));
    const custom = rawSources.filter((source) => !source.builtIn).map((source) => createPromptSource(source));

    const rawSchedule = isRecord(rawPromptSources.schedule) ? rawPromptSources.schedule : {};
    const schedule: PromptSourceSchedule = {
        intervalMinutes: typeof rawSchedule.intervalMinutes === "number" && Number.isFinite(rawSchedule.intervalMinutes) && rawSchedule.intervalMinutes >= 0 ? rawSchedule.intervalMinutes : 30,
        lastFetchedAt: typeof rawSchedule.lastFetchedAt === "string" ? rawSchedule.lastFetchedAt : "",
    };

    return { sources: [...builtIn, ...custom], schedule };
}

export function exportAppConfig() {
    const { config, webdav } = useConfigStore.getState();
    const { sources, schedule } = usePromptSourceStore.getState();
    const data: AppConfigFile = { app: "awesome-canvas", version: 1, exportedAt: new Date().toISOString(), config, webdav, promptSources: { sources, schedule } };
    saveAs(new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }), "awesome-canvas-config.json");
}

export async function importAppConfig(file: File, options?: ImportAppConfigOptions): Promise<boolean> {
    let raw: unknown;
    try {
        raw = JSON.parse(await file.text());
    } catch {
        throw new Error(i18n.t("config.invalidFile"));
    }
    if (!isRecord(raw) || (raw.app !== "awesome-canvas" && raw.app !== "infinite-canvas") || raw.version !== 1 || !isRecord(raw.config) || !isRecord(raw.webdav) || !isRecord(raw.promptSources)) {
        throw new Error(i18n.t("config.invalidFile"));
    }

    const channels = normalizeImportedChannels(raw.config);
    const scriptModels = channels.flatMap((channel) => channel.models.filter((model) => Boolean(model.script?.trim())).map((model) => `${channel.name} / ${model.name}`));
    if (scriptModels.length > 0 && options?.confirmScripts) {
        const confirmed = await options.confirmScripts(scriptModels);
        if (!confirmed) return false;
    }

    const modelConfig = normalizeImportedModelConfig(raw.config);
    const proxyConfig = {
        proxyEnabled: Boolean(raw.config.proxyEnabled),
        proxyUrl: typeof raw.config.proxyUrl === "string" && raw.config.proxyUrl.trim() ? raw.config.proxyUrl.trim() : DEFAULT_LOCAL_PROXY_URL,
    };
    const webdavConfig = normalizeImportedWebdav(raw.webdav);
    const promptSources = normalizeImportedPromptSources(raw.promptSources);

    // Persist into every backing store so changes survive reload and stay aligned with projected useConfigStore.
    useChannelStore.getState().setChannels(channels);
    useModelStore.getState().setModelConfig(modelConfig);
    useProxyStore.getState().updateProxyConfig(proxyConfig);
    useWebdavStore.getState().setWebdavConfig(webdavConfig);
    usePromptSourceStore.setState(promptSources);
    return true;
}
