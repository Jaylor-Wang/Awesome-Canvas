import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import i18n from "@/i18n";
import { localForageStorage, readStoredCollection } from "@/lib/localforage-storage";
import { cleanupUnusedImages, ensureImagePreview, previewUrlFor, resolveImageUrl, uploadImage } from "@/services/image-storage";
import { cleanupUnusedMedia, resolveMediaUrl } from "@/services/file-storage";
import { useLocalDirectoryStore } from "./use-local-directory-store";
import { flushCanvasPageEdits, readSavedCanvasProjects, useCanvasStore } from "./canvas/use-canvas-store";
export type AssetKind = "text" | "image" | "video";
export type TextAsset = AssetBase<"text"> & { data: { content: string } };
export type ImageAsset = AssetBase<"image"> & { data: { dataUrl: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string } };
export type VideoAsset = AssetBase<"video"> & { data: { url: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string } };
export type Asset = TextAsset | ImageAsset | VideoAsset;

type AssetBase<T extends AssetKind> = {
    id: string;
    kind: T;
    title: string;
    coverUrl: string;
    tags: string[];
    source?: string;
    note?: string;
    createdAt: string;
    updatedAt: string;
    metadata?: Record<string, unknown>;
};

type AssetStore = {
    hydrated: boolean;
    hydrationError: Error | null;
    assets: Asset[];
    addAsset: (asset: Omit<Asset, "id" | "createdAt" | "updatedAt">) => string;
    updateAsset: (id: string, patch: Partial<Omit<Asset, "id" | "createdAt">>) => void;
    removeAsset: (id: string) => void;
    replaceAssets: (assets: Asset[]) => void;
    cleanupImages: (extra?: unknown) => void;
};

function assertAssetCatalogReady(state: AssetStore) {
    if (!state.hydrated) throw new Error(i18n.t(state.hydrationError ? "assets.storageLoadFailed" : "assets.storageLoading"));
}

export function retryAssetHydration() {
    if (!useAssetStore.getState().hydrationError) return;
    useAssetStore.setState({ hydrationError: null });
    return useAssetStore.persist.rehydrate();
}

// 卡片用缩略图渲染，自定义封面（远程地址或单独上传的封面）保持原样。
export function assetCoverUrl(asset: Asset) {
    const own = asset.kind === "image" ? asset.data.dataUrl : "";
    const cover = asset.coverUrl || own;
    return asset.kind === "image" && cover === own ? previewUrlFor(asset.data.storageKey) || cover : cover;
}

const ASSET_STORE_KEY = "infinite-canvas:asset_store";
let lastAssets: Asset[] | undefined;

async function readAssetCatalog() {
    const value = await readStoredCollection(ASSET_STORE_KEY);
    if (value === null) return null;
    const parsed = JSON.parse(value) as StorageValue<AssetStore>;
    if (!Array.isArray(parsed?.state?.assets)) throw new Error("Invalid asset catalog");
    return parsed;
}

const assetStorage: PersistStorage<AssetStore> = {
    getItem: async () => {
        const parsed = await readAssetCatalog();
        if (!parsed) return null;
        let migrated = false;
        const assets = await Promise.all(
            parsed.state.assets.map(async (asset) => {
                if (asset.kind === "video" && asset.data.storageKey) return { ...asset, data: { ...asset.data, url: await resolveMediaUrl(asset.data.storageKey, asset.data.url) } };
                if (asset.kind !== "image") return asset;
                if (asset.data.storageKey) {
                    void ensureImagePreview(asset.data.storageKey);
                    return {
                        ...asset,
                        coverUrl: asset.coverUrl.startsWith("blob:") ? await resolveImageUrl(asset.data.storageKey, asset.coverUrl) : asset.coverUrl,
                        data: { ...asset.data, dataUrl: await resolveImageUrl(asset.data.storageKey, asset.data.dataUrl) },
                    };
                }
                if (!asset.data.dataUrl.startsWith("data:image/")) return asset;
                const image = await uploadImage(asset.data.dataUrl);
                if (!image.storageKey) return asset;
                migrated = true;
                return { ...asset, coverUrl: asset.coverUrl.startsWith("data:image/") ? image.url : asset.coverUrl, data: { ...asset.data, dataUrl: image.url, storageKey: image.storageKey, bytes: image.bytes, mimeType: image.mimeType } };
            }),
        );
        // Commit a legacy migration only after every entry has been read successfully.
        if (migrated) await localForageStorage.setItem(ASSET_STORE_KEY, JSON.stringify({ state: { assets }, version: parsed.version }));
        return { ...parsed, state: { ...parsed.state, assets } };
    },
    setItem: (name, value) => {
        if (!useAssetStore.getState().hydrated || value.state.assets === lastAssets) return;
        lastAssets = value.state.assets;
        return localForageStorage.setItem(name, JSON.stringify(value));
    },
    removeItem: (name) => localForageStorage.removeItem(name),
};

export const useAssetStore = create<AssetStore>()(
    persist(
        (set, get) => ({
            hydrated: false,
            hydrationError: null,
            assets: [],
            addAsset: (asset) => {
                assertAssetCatalogReady(get());
                const now = new Date().toISOString();
                const id = nanoid();
                const newAsset = { ...asset, id, createdAt: now, updatedAt: now } as Asset;
                set((state) => {
                    const nextAssets = [newAsset, ...state.assets];
                    void useLocalDirectoryStore.getState().onAssetAdded(newAsset, nextAssets);
                    return { assets: nextAssets };
                });
                return id;
            },
            updateAsset: (id, patch) => {
                assertAssetCatalogReady(get());
                set((state) => {
                    const nextAssets = state.assets.map((asset) => (asset.id === id ? ({ ...asset, ...patch, updatedAt: new Date().toISOString() } as Asset) : asset));
                    const updated = nextAssets.find((a) => a.id === id);
                    if (updated) {
                        void useLocalDirectoryStore.getState().onAssetAdded(updated, nextAssets);
                    }
                    return { assets: nextAssets };
                });
            },
            removeAsset: (id) => {
                assertAssetCatalogReady(get());
                set((state) => {
                    const target = state.assets.find((asset) => asset.id === id);
                    const assets = state.assets.filter((asset) => asset.id !== id);
                    get().cleanupImages({ assets });
                    if (target) {
                        void useLocalDirectoryStore.getState().onAssetRemoved(target, assets);
                    }
                    return { assets };
                });
            },
            replaceAssets: (assets) => {
                assertAssetCatalogReady(get());
                set({ assets });
            },
            cleanupImages: (extra) => {
                window.setTimeout(async () => {
                    try {
                        if (!get().hydrated || useCanvasStore.getState().hydrationError) return;
                        const [savedProjects, savedAssets] = await Promise.all([readSavedCanvasProjects(), readAssetCatalog()]);
                        flushCanvasPageEdits();
                        const usedData = { assets: get().assets, savedAssets: savedAssets?.state.assets, projects: useCanvasStore.getState().projects, savedProjects, extra };
                        await cleanupUnusedImages(usedData);
                        await cleanupUnusedMedia(usedData);
                    } catch (error) {
                        console.error("Failed to clean up unused canvas media", error);
                    }
                }, 0);
            },
        }),
        {
            name: ASSET_STORE_KEY,
            storage: assetStorage,
            partialize: (state) => ({ assets: state.assets }) as StorageValue<AssetStore>["state"],
            merge: (saved, current) => ({ ...current, assets: (saved as Partial<AssetStore> | undefined)?.assets ?? current.assets }),
            onRehydrateStorage: () => (state, error) => {
                if (!state) {
                    const hydrationError = error instanceof Error ? error : new Error("Failed to load assets", { cause: error });
                    console.error("Failed to load assets", hydrationError);
                    useAssetStore.setState({ hydrated: false, hydrationError });
                    return;
                }
                lastAssets = state.assets;
                useAssetStore.setState({ hydrated: true, hydrationError: null });
            },
        },
    ),
);
