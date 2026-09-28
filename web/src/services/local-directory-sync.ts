import localforage from "localforage";
import { getMediaBlob } from "@/services/file-storage";
import { getImageBlob } from "@/services/image-storage";
import type { Asset } from "@/stores/use-asset-store";

declare global {
    interface Window {
        showDirectoryPicker?: (options?: { mode?: "read" | "readwrite"; startIn?: string }) => Promise<FileSystemDirectoryHandle>;
    }
    interface FileSystemHandle {
        queryPermission(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
        requestPermission(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
    }
}

const handleStore = localforage.createInstance({
    name: "infinite-canvas",
    storeName: "directory_handles",
});

const ASSETS_HANDLE_KEY = "assets_directory_handle";

export function isFileSystemAccessSupported(): boolean {
    return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
}

export function safeFileName(value: string): string {
    return (value || "untitled")
        .trim()
        .replace(/[\\/:*?"<>|\r\n]/g, "_")
        .slice(0, 50);
}

export function assetFileExtension(mimeType: string, kind: Asset["kind"]): string {
    if (mimeType.includes("png")) return "png";
    if (mimeType.includes("jpeg")) return "jpg";
    if (mimeType.includes("webp")) return "webp";
    if (mimeType.includes("gif")) return "gif";
    if (mimeType.includes("mp4")) return "mp4";
    if (mimeType.includes("webm")) return "webm";
    return kind === "image" ? "png" : kind === "video" ? "mp4" : "txt";
}

export function getAssetRelativePath(asset: Asset): string[] {
    const ext = assetFileExtension(asset.kind === "image" ? asset.data.mimeType : asset.kind === "video" ? asset.data.mimeType : "text/plain", asset.kind);
    const baseName = `${safeFileName(asset.title || asset.id)}_${asset.id.slice(0, 6)}.${ext}`;
    if (asset.kind === "image") return ["images", baseName];
    if (asset.kind === "video") return ["videos", baseName];
    return ["texts", baseName];
}

export async function verifyDirectoryPermission(handle: FileSystemDirectoryHandle, readWrite = true): Promise<boolean> {
    const mode = readWrite ? ("readwrite" as const) : ("read" as const);
    try {
        if ((await handle.queryPermission({ mode })) === "granted") {
            return true;
        }
        return (await handle.requestPermission({ mode })) === "granted";
    } catch {
        return false;
    }
}

export async function getSavedDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
    try {
        const handle = await handleStore.getItem<FileSystemDirectoryHandle>(ASSETS_HANDLE_KEY);
        if (!handle) return null;
        const valid = await verifyDirectoryPermission(handle, false);
        return valid ? handle : null;
    } catch {
        return null;
    }
}

export async function promptChooseDirectory(): Promise<FileSystemDirectoryHandle> {
    if (!isFileSystemAccessSupported() || !window.showDirectoryPicker) {
        throw new Error("Browser does not support File System Access API");
    }
    const handle = await window.showDirectoryPicker({
        mode: "readwrite",
        startIn: "downloads",
    });
    await verifyDirectoryPermission(handle, true);
    await handleStore.setItem(ASSETS_HANDLE_KEY, handle);
    return handle;
}

export async function clearSavedDirectoryHandle(): Promise<void> {
    await handleStore.removeItem(ASSETS_HANDLE_KEY);
}

export async function writeDirectoryFile(dirHandle: FileSystemDirectoryHandle, pathSegments: string[], data: Blob | string): Promise<void> {
    if (!pathSegments.length) return;
    let currentDir = dirHandle;
    for (let i = 0; i < pathSegments.length - 1; i++) {
        const seg = pathSegments[i];
        if (seg) {
            currentDir = await currentDir.getDirectoryHandle(seg, { create: true });
        }
    }
    const fileName = pathSegments[pathSegments.length - 1];
    if (!fileName) return;
    const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(data);
    await writable.close();
}

export async function removeDirectoryFile(dirHandle: FileSystemDirectoryHandle, pathSegments: string[]): Promise<void> {
    if (!pathSegments.length) return;
    try {
        let currentDir = dirHandle;
        for (let i = 0; i < pathSegments.length - 1; i++) {
            const seg = pathSegments[i];
            if (seg) {
                currentDir = await currentDir.getDirectoryHandle(seg, { create: false });
            }
        }
        const fileName = pathSegments[pathSegments.length - 1];
        if (fileName) {
            await currentDir.removeEntry(fileName);
        }
    } catch {
        // Ignore file not found errors
    }
}

export async function getAssetBlobOrText(asset: Asset): Promise<Blob | string | null> {
    if (asset.kind === "text") {
        return asset.data.content;
    }
    if (asset.kind === "image") {
        if (asset.data.storageKey) {
            const blob = await getImageBlob(asset.data.storageKey);
            if (blob) return blob;
        }
        if (asset.data.dataUrl && !asset.data.dataUrl.startsWith("blob:")) {
            try {
                const res = await fetch(asset.data.dataUrl);
                if (res.ok) return await res.blob();
            } catch {
                // Ignore fetch error
            }
        }
    }
    if (asset.kind === "video") {
        if (asset.data.storageKey) {
            const blob = await getMediaBlob(asset.data.storageKey);
            if (blob) return blob;
        }
        if (asset.data.url && !asset.data.url.startsWith("blob:")) {
            try {
                const res = await fetch(asset.data.url);
                if (res.ok) return await res.blob();
            } catch {
                // Ignore fetch error
            }
        }
    }
    return null;
}

export async function writeAssetsManifest(dirHandle: FileSystemDirectoryHandle, assets: Asset[]): Promise<void> {
    const manifest = {
        app: "infinite-canvas",
        version: 1,
        syncedAt: new Date().toISOString(),
        total: assets.length,
        assets: assets.map((asset) => ({
            id: asset.id,
            kind: asset.kind,
            title: asset.title,
            tags: asset.tags,
            source: asset.source,
            note: asset.note,
            relativePath: getAssetRelativePath(asset).join("/"),
            createdAt: asset.createdAt,
            updatedAt: asset.updatedAt,
        })),
    };
    await writeDirectoryFile(dirHandle, ["assets.json"], JSON.stringify(manifest, null, 2));
}

export async function syncSingleAssetToDirectory(dirHandle: FileSystemDirectoryHandle, asset: Asset): Promise<void> {
    const data = await getAssetBlobOrText(asset);
    if (!data) return;
    const path = getAssetRelativePath(asset);
    await writeDirectoryFile(dirHandle, path, data);
}

export async function removeSingleAssetFromDirectory(dirHandle: FileSystemDirectoryHandle, asset: Asset): Promise<void> {
    const path = getAssetRelativePath(asset);
    await removeDirectoryFile(dirHandle, path);
}

export async function syncAllAssetsToDirectory(dirHandle: FileSystemDirectoryHandle, assets: Asset[], onProgress?: (synced: number, total: number) => void): Promise<void> {
    let synced = 0;
    for (const asset of assets) {
        try {
            await syncSingleAssetToDirectory(dirHandle, asset);
        } catch (err) {
            console.warn(`Failed to sync asset ${asset.id} to directory:`, err);
        }
        synced++;
        onProgress?.(synced, assets.length);
    }
    await writeAssetsManifest(dirHandle, assets);
}
