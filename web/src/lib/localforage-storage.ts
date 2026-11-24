import localforage from "localforage";
import type { StateStorage } from "zustand/middleware";

const appStateStorageOptions = { name: "infinite-canvas", storeName: "app_state" };
localforage.config(appStateStorageOptions);

const canvasIndexedDb = localforage.createInstance({ ...appStateStorageOptions, driver: [localforage.INDEXEDDB] });
const legacyCanvasKeyPrefix = `${appStateStorageOptions.name}/${appStateStorageOptions.storeName}/`;

// Preserve the existing database and read legacy fallback data without writing new project data to localStorage.
export const canvasIndexedDbStorage = {
    async getItem(name: string) {
        const value = await canvasIndexedDb.getItem<string>(name);
        if (value !== null) return value;
        try {
            const directFallback = window.localStorage.getItem(name);
            if (directFallback !== null) return directFallback;
            const serialized = window.localStorage.getItem(legacyCanvasKeyPrefix + name);
            if (serialized === null) return null;
            const legacyValue: unknown = JSON.parse(serialized);
            return typeof legacyValue === "string" ? legacyValue : null;
        } catch {
            return null;
        }
    },
    async setItem(name: string, value: string) {
        await canvasIndexedDb.setItem(name, value);
    },
    async removeItem(name: string) {
        await canvasIndexedDb.removeItem(name);
        try {
            window.localStorage.removeItem(name);
            window.localStorage.removeItem(legacyCanvasKeyPrefix + name);
        } catch {
            // Legacy storage may be disabled even when IndexedDB is available.
        }
    },
};

export const localForageStorage: StateStorage = {
    getItem: async (name) => {
        if (typeof window === "undefined") return null;
        try {
            return (await localforage.getItem<string>(name)) || null;
        } catch {
            return window.localStorage.getItem(name);
        }
    },
    setItem: async (name, value) => {
        if (typeof window === "undefined") return;
        try {
            await localforage.setItem(name, value);
        } catch {
            window.localStorage.setItem(name, value);
        }
    },
    removeItem: async (name) => {
        if (typeof window === "undefined") return;
        try {
            await localforage.removeItem(name);
        } catch {
            window.localStorage.removeItem(name);
        }
    },
};
