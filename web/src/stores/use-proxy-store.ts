import { create } from "zustand";
import { persist } from "zustand/middleware";

export const DEFAULT_LOCAL_PROXY_URL = "http://127.0.0.1:23210";
export const PROXY_STORE_KEY = "infinite-canvas:proxy_config_store";

export type ProxyConfigState = {
    proxyEnabled: boolean;
    proxyUrl: string;
};

export type ProxyStore = ProxyConfigState & {
    setProxyEnabled: (enabled: boolean) => void;
    setProxyUrl: (url: string) => void;
    updateProxyConfig: (partial: Partial<ProxyConfigState>) => void;
};

export const defaultProxyConfig: ProxyConfigState = {
    proxyEnabled: false,
    proxyUrl: DEFAULT_LOCAL_PROXY_URL,
};

export const useProxyStore = create<ProxyStore>()(
    persist(
        (set) => ({
            ...defaultProxyConfig,
            setProxyEnabled: (proxyEnabled) => set({ proxyEnabled }),
            setProxyUrl: (proxyUrl) => set({ proxyUrl }),
            updateProxyConfig: (partial) => set((state) => ({ ...state, ...partial })),
        }),
        {
            name: PROXY_STORE_KEY,
            merge: (persisted, current) => {
                const persistedState = (persisted || {}) as Partial<ProxyConfigState>;
                return {
                    ...current,
                    proxyEnabled: Boolean(persistedState.proxyEnabled),
                    proxyUrl: persistedState.proxyUrl || DEFAULT_LOCAL_PROXY_URL,
                };
            },
        },
    ),
);

export function normalizeLocalProxyUrl(value: string) {
    const trimmed = value.trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

/** Prefix an outgoing request with the local forwarding proxy so the browser is not blocked by CORS. */
export function withLocalProxy(url: string) {
    const { proxyEnabled, proxyUrl } = useProxyStore.getState();
    if (!proxyEnabled || !/^https?:\/\//i.test(url)) return url;
    const base = normalizeLocalProxyUrl(proxyUrl);
    if (!base || url.startsWith(`${base}/`)) return url;
    return `${base}/${url}`;
}

export function buildApiUrl(baseUrl: string, path: string) {
    const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
    const lowerBaseUrl = normalizedBaseUrl.toLowerCase();
    const apiBaseUrl = lowerBaseUrl.endsWith("/v1") ? normalizedBaseUrl : `${normalizedBaseUrl}/v1`;
    return withLocalProxy(`${apiBaseUrl}${path}`);
}
