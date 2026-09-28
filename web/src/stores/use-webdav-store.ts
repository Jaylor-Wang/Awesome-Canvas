import { create } from "zustand";
import { persist } from "zustand/middleware";

export type WebdavSyncConfig = {
    url: string;
    username: string;
    password: string;
    directory: string;
    lastSyncedAt: string;
};

export const defaultWebdavSyncConfig: WebdavSyncConfig = {
    url: "",
    username: "",
    password: "",
    directory: "infinite-canvas",
    lastSyncedAt: "",
};

export const WEBDAV_STORE_KEY = "infinite-canvas:webdav_config_store";

export type WebdavStore = {
    webdav: WebdavSyncConfig;
    updateWebdavConfig: <K extends keyof WebdavSyncConfig>(key: K, value: WebdavSyncConfig[K]) => void;
    setWebdavConfig: (config: Partial<WebdavSyncConfig>) => void;
};

export const useWebdavStore = create<WebdavStore>()(
    persist(
        (set) => ({
            webdav: defaultWebdavSyncConfig,
            updateWebdavConfig: (key, value) =>
                set((state) => ({
                    webdav: {
                        ...state.webdav,
                        [key]: value,
                    },
                })),
            setWebdavConfig: (config) =>
                set((state) => ({
                    webdav: {
                        ...state.webdav,
                        ...config,
                    },
                })),
        }),
        {
            name: WEBDAV_STORE_KEY,
            merge: (persisted, current) => {
                const persistedState = (persisted || {}) as Partial<WebdavStore>;
                const persistedWebdav = (persistedState.webdav || {}) as Partial<WebdavSyncConfig>;
                return {
                    ...current,
                    webdav: { ...defaultWebdavSyncConfig, ...persistedWebdav },
                };
            },
        },
    ),
);
