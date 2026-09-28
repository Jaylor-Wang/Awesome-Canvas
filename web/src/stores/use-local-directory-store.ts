import { create } from "zustand";
import type { Asset } from "./use-asset-store";
import {
    clearSavedDirectoryHandle,
    getSavedDirectoryHandle,
    isFileSystemAccessSupported,
    promptChooseDirectory,
    removeSingleAssetFromDirectory,
    syncAllAssetsToDirectory,
    syncSingleAssetToDirectory,
    verifyDirectoryPermission,
    writeAssetsManifest,
} from "@/services/local-directory-sync";

type SyncProgress = {
    synced: number;
    total: number;
};

type LocalDirectoryState = {
    isSupported: boolean;
    isConnected: boolean;
    directoryName: string | null;
    syncing: boolean;
    syncProgress: SyncProgress | null;
    lastSyncTime: string | null;
    handle: FileSystemDirectoryHandle | null;

    init: () => Promise<void>;
    bindDirectory: () => Promise<boolean>;
    unbindDirectory: () => Promise<void>;
    syncAll: (assets: Asset[]) => Promise<boolean>;
    onAssetAdded: (asset: Asset, allAssets?: Asset[]) => Promise<void>;
    onAssetRemoved: (asset: Asset, allAssets?: Asset[]) => Promise<void>;
};

let manifestTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleManifestUpdate(handle: FileSystemDirectoryHandle, assets: Asset[]) {
    clearTimeout(manifestTimer ?? undefined);
    manifestTimer = setTimeout(() => {
        manifestTimer = null;
        void writeAssetsManifest(handle, assets);
    }, 1500);
}
export const useLocalDirectoryStore = create<LocalDirectoryState>((set, get) => ({
    isSupported: isFileSystemAccessSupported(),
    isConnected: false,
    directoryName: null,
    syncing: false,
    syncProgress: null,
    lastSyncTime: null,
    handle: null,

    init: async () => {
        if (!isFileSystemAccessSupported()) return;
        const handle = await getSavedDirectoryHandle();
        if (handle) {
            set({
                isConnected: true,
                directoryName: handle.name,
                handle,
            });
        }
    },

    bindDirectory: async () => {
        try {
            const handle = await promptChooseDirectory();
            set({
                isConnected: true,
                directoryName: handle.name,
                handle,
                lastSyncTime: new Date().toLocaleTimeString(),
            });
            return true;
        } catch (error) {
            console.warn("User cancelled or failed to bind directory:", error);
            return false;
        }
    },

    unbindDirectory: async () => {
        await clearSavedDirectoryHandle();
        set({
            isConnected: false,
            directoryName: null,
            handle: null,
            syncProgress: null,
        });
    },

    syncAll: async (assets: Asset[]) => {
        let handle = get().handle;
        if (!handle) {
            handle = await getSavedDirectoryHandle();
        }
        if (!handle) return false;

        const hasPermission = await verifyDirectoryPermission(handle, true);
        if (!hasPermission) {
            set({ isConnected: false });
            return false;
        }

        set({ syncing: true, syncProgress: { synced: 0, total: assets.length } });
        try {
            await syncAllAssetsToDirectory(handle, assets, (synced, total) => {
                set({ syncProgress: { synced, total } });
            });
            set({
                isConnected: true,
                directoryName: handle.name,
                handle,
                syncing: false,
                syncProgress: null,
                lastSyncTime: new Date().toLocaleTimeString(),
            });
            return true;
        } catch (error) {
            console.error("Failed to sync all assets to local directory:", error);
            set({ syncing: false, syncProgress: null });
            return false;
        }
    },

    onAssetAdded: async (asset: Asset, allAssets?: Asset[]) => {
        const handle = get().handle;
        if (!handle || !get().isConnected) return;
        try {
            await syncSingleAssetToDirectory(handle, asset);
            if (allAssets) {
                scheduleManifestUpdate(handle, allAssets);
            }
            set({ lastSyncTime: new Date().toLocaleTimeString() });
        } catch (error) {
            console.warn("Failed to sync new asset to local directory:", error);
        }
    },

    onAssetRemoved: async (asset: Asset, allAssets?: Asset[]) => {
        const handle = get().handle;
        if (!handle || !get().isConnected) return;
        try {
            await removeSingleAssetFromDirectory(handle, asset);
            if (allAssets) {
                scheduleManifestUpdate(handle, allAssets);
            }
            set({ lastSyncTime: new Date().toLocaleTimeString() });
        } catch (error) {
            console.warn("Failed to remove asset from local directory:", error);
        }
    },
}));
