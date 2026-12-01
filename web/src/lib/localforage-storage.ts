import localforage from "localforage";
import type { StateStorage } from "zustand/middleware";

const appStateStorageOptions = { name: "infinite-canvas", storeName: "app_state" };
localforage.config(appStateStorageOptions);

const canvasIndexedDb = localforage.createInstance({ ...appStateStorageOptions, driver: [localforage.INDEXEDDB] });
const legacyCanvasKeyPrefix = `${appStateStorageOptions.name}/${appStateStorageOptions.storeName}/`;

function readLegacyCanvas(name: string): string | null {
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
}

// Keep the read and the write in one transaction so other tabs cannot interleave their writes.
function updateCanvasRecord(db: IDBDatabase, name: string, update: (current: string | null) => string): Promise<void> {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(appStateStorageOptions.storeName, "readwrite");
        const store = transaction.objectStore(appStateStorageOptions.storeName);
        const request = store.get(name);
        let updateError: unknown;
        request.onsuccess = () => {
            try {
                store.put(update(request.result ?? readLegacyCanvas(name)), name);
            } catch (error) {
                updateError = error;
                transaction.abort();
            }
        };
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(updateError ?? transaction.error ?? new Error("Canvas storage transaction aborted"));
    });
}

export const canvasIndexedDbStorage = {
    async getItem(name: string) {
        return (await canvasIndexedDb.getItem<string>(name)) ?? readLegacyCanvas(name);
    },
    async updateItem(name: string, update: (current: string | null) => string) {
        // Let localForage initialize the existing store before opening a transaction on it.
        await canvasIndexedDb.ready();
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(appStateStorageOptions.name);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        db.onversionchange = () => db.close();
        try {
            await updateCanvasRecord(db, name, update);
        } finally {
            db.close();
        }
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

// Unlike the generic cache adapter, an authoritative collection must not treat a failed read as empty.
export async function readStoredCollection(name: string): Promise<string | null> {
    if (typeof window === "undefined") return null;
    return (await localforage.getItem<string>(name)) ?? window.localStorage.getItem(name);
}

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
