import { useMemo } from "react";
import { create } from "zustand";
import {
    type ApiCallFormat,
    type ModelCapability,
    type ChannelModel,
    type ModelChannel,
    type ChannelCredentialsImportResult,
    OPENAI_BASE_URL,
    GEMINI_BASE_URL,
    CHANNEL_MODEL_SEPARATOR,
    useChannelStore,
    defaultChannels,
    createModelChannel,
    normalizeChannelModels,
    encodeChannelModel,
    isChannelModelValue,
    decodeChannelModel,
    modelOptionName,
    modelOptionsFromChannels,
    normalizeModelOptionValue,
    modelOptionLabel as channelModelOptionLabel,
    resolveModelChannel as channelResolveModelChannel,
    upsertChannelCredentials as channelUpsertCredentials,
    defaultBaseUrlForApiFormat,
    guessCapability,
} from "./use-channel-store";
import {
    type ReasoningEffort,
    type ModelConfigState,
    defaultModelConfig,
    useModelStore,
    boolConfig,
    modelCapabilityOf as modelCapabilityOfHelper,
    modelMatchesCapability as modelMatchesCapabilityHelper,
    resolveModelForCapability as resolveModelForCapabilityHelper,
    selectableModelsByCapability as selectableModelsByCapabilityHelper,
    resolveModelScript as resolveModelScriptHelper,
    isAiConfigReady as isAiConfigReadyHelper,
} from "./use-model-store";
import { DEFAULT_LOCAL_PROXY_URL, useProxyStore, normalizeLocalProxyUrl, withLocalProxy, buildApiUrl } from "./use-proxy-store";
import { type WebdavSyncConfig, defaultWebdavSyncConfig, useWebdavStore } from "./use-webdav-store";

export type { ApiCallFormat, ModelCapability, ReasoningEffort, ChannelModel, ModelChannel, WebdavSyncConfig, ChannelCredentialsImportResult, ModelConfigState };

export {
    OPENAI_BASE_URL,
    GEMINI_BASE_URL,
    CHANNEL_MODEL_SEPARATOR,
    DEFAULT_LOCAL_PROXY_URL,
    defaultWebdavSyncConfig,
    boolConfig,
    guessCapability,
    createModelChannel,
    normalizeChannelModels,
    encodeChannelModel,
    isChannelModelValue,
    decodeChannelModel,
    modelOptionName,
    modelOptionsFromChannels,
    normalizeModelOptionValue,
    defaultBaseUrlForApiFormat,
    normalizeLocalProxyUrl,
    withLocalProxy,
    buildApiUrl,
};

export type ConfigTabKey = "channels" | "local-proxy" | "preferences" | "prompt-sources" | "webdav" | "local-storage";
export const CONFIG_STORE_KEY = "infinite-canvas:ai_config_store";

export type AiConfig = ModelConfigState & {
    channelMode: "remote" | "local";
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    channels: ModelChannel[];
    proxyEnabled: boolean;
    proxyUrl: string;
};

export const defaultConfig: AiConfig = {
    ...defaultModelConfig,
    channelMode: "local",
    baseUrl: OPENAI_BASE_URL,
    apiKey: "",
    apiFormat: "openai",
    channels: defaultChannels,
    proxyEnabled: false,
    proxyUrl: DEFAULT_LOCAL_PROXY_URL,
};

function assembleAiConfig(): AiConfig {
    const channelState = useChannelStore.getState();
    const modelState = useModelStore.getState();
    const proxyState = useProxyStore.getState();
    const activeChannel = channelState.channels[0];
    return {
        ...modelState,
        channelMode: channelState.channelMode,
        baseUrl: activeChannel?.baseUrl || OPENAI_BASE_URL,
        apiKey: activeChannel?.apiKey || "",
        apiFormat: activeChannel?.apiFormat || "openai",
        channels: channelState.channels,
        proxyEnabled: proxyState.proxyEnabled,
        proxyUrl: proxyState.proxyUrl,
    };
}

export type ConfigStore = {
    config: AiConfig;
    webdav: WebdavSyncConfig;
    isConfigOpen: boolean;
    configTab: ConfigTabKey;
    shouldPromptContinue: boolean;
    updateConfig: <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;
    importChannelCredentials: (input: { baseUrl?: string | null; apiKey?: string | null }) => ChannelCredentialsImportResult;
    updateWebdavConfig: <K extends keyof WebdavSyncConfig>(key: K, value: WebdavSyncConfig[K]) => void;
    isAiConfigReady: (config: AiConfig, model: string) => boolean;
    openConfigDialog: (shouldPromptContinue?: boolean, tab?: ConfigTabKey) => void;
    setConfigDialogOpen: (isOpen: boolean) => void;
    clearPromptContinue: () => void;
};

export const useConfigStore = create<ConfigStore>()((set) => ({
    config: assembleAiConfig(),
    webdav: useWebdavStore.getState().webdav,
    isConfigOpen: false,
    configTab: "channels",
    shouldPromptContinue: false,
    updateConfig: (key, value) => {
        if (key === "proxyEnabled") {
            useProxyStore.getState().setProxyEnabled(Boolean(value));
        } else if (key === "proxyUrl") {
            useProxyStore.getState().setProxyUrl(String(value));
        } else if (key === "channels") {
            useChannelStore.getState().setChannels(value as ModelChannel[]);
        } else if (key === "channelMode") {
            useChannelStore.setState({ channelMode: value as "remote" | "local" });
        } else if (key === "baseUrl" || key === "apiKey") {
            const { channels, updateChannel } = useChannelStore.getState();
            if (channels[0]) {
                updateChannel(channels[0].id, { [key]: String(value) });
            }
        } else if (key === "apiFormat") {
            const { channels, updateChannel } = useChannelStore.getState();
            if (channels[0]) {
                updateChannel(channels[0].id, { apiFormat: value as ApiCallFormat });
            }
        } else {
            useModelStore.getState().setModelConfig({ [key]: value });
        }
    },
    importChannelCredentials: (input) => useChannelStore.getState().importChannelCredentials(input),
    updateWebdavConfig: (key, value) => useWebdavStore.getState().updateWebdavConfig(key, value),
    isAiConfigReady: (config, model) => isAiConfigReadyHelper(config.channels, model),
    openConfigDialog: (shouldPromptContinue = false, configTab = "channels") => set({ isConfigOpen: true, shouldPromptContinue, configTab }),
    setConfigDialogOpen: (isConfigOpen) => set({ isConfigOpen }),
    clearPromptContinue: () => set({ shouldPromptContinue: false }),
}));

const syncProjectedState = () => {
    useConfigStore.setState({
        config: assembleAiConfig(),
        webdav: useWebdavStore.getState().webdav,
    });
};

useChannelStore.subscribe(syncProjectedState);
useModelStore.subscribe(syncProjectedState);
useProxyStore.subscribe(syncProjectedState);
useWebdavStore.subscribe(syncProjectedState);

export function useEffectiveConfig() {
    const config = useConfigStore((state) => state.config);
    return useMemo(() => ({ ...config, channelMode: "local" as const }), [config]);
}

export function modelCapabilityOf(config: AiConfig, value: string) {
    return modelCapabilityOfHelper(config.channels, value);
}

export function modelMatchesCapability(config: AiConfig, value: string, capability?: ModelCapability) {
    return modelMatchesCapabilityHelper(config.channels, value, capability);
}

export function resolveModelForCapability(config: AiConfig, currentModel: string | undefined, capability: ModelCapability) {
    return resolveModelForCapabilityHelper(config.channels, currentModel, capability);
}

export function selectableModelsByCapability(config: AiConfig, capability?: ModelCapability) {
    return selectableModelsByCapabilityHelper(config.channels, capability);
}

export function resolveModelScript(config: AiConfig, value: string) {
    return resolveModelScriptHelper(config.channels, value);
}

export function modelOptionLabel(config: AiConfig, value: string) {
    return channelModelOptionLabel(config.channels, value);
}

export function resolveModelChannel(config: AiConfig, value: string) {
    return channelResolveModelChannel(config.channels, value);
}

export function resolveModelRequestConfig(config: AiConfig, value: string) {
    const channel = channelResolveModelChannel(config.channels, value);
    return {
        ...config,
        model: modelOptionName(value || config.model),
        baseUrl: channel.baseUrl,
        apiKey: channel.apiKey,
        apiFormat: channel.apiFormat,
    };
}

export function upsertChannelCredentials(config: AiConfig, input: { baseUrl?: string | null; apiKey?: string | null }): ChannelCredentialsImportResult & { config: AiConfig } {
    const { result, channels } = channelUpsertCredentials(config.channels, input);
    return {
        ...result,
        config: {
            ...config,
            channels,
        },
    };
}
