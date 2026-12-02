import { withLocalProxy } from "@/stores/use-config-store";
import { collectMediaStorageKeys } from "@/lib/media-storage-keys";
import { createWorkspaceMediaKey, readWorkspaceMedia, writeWorkspaceMedia } from "./workspace-storage";

export type UploadedFile = { url: string; storageKey: string; bytes: number; mimeType: string; width?: number; height?: number; durationMs?: number };

const objectUrls = new Map<string, string>();

export async function uploadMediaFile(input: string | Blob, prefix = "file", options?: { projectId?: string; signal?: AbortSignal }): Promise<UploadedFile> {
    let blob = input;
    if (typeof blob === "string") {
        const response = await fetch(withLocalProxy(blob), { signal: options?.signal });
        if (!response.ok) throw new Error(`Media download failed (${response.status})`);
        blob = await response.blob();
    }
    const storageKey = createWorkspaceMediaKey(prefix, blob.type, options?.projectId);
    await writeWorkspaceMedia(storageKey, blob, options?.signal);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    const meta = blob.type.startsWith("video/") ? await readVideoMeta(url) : blob.type.startsWith("audio/") ? await readAudioMeta(url) : {};
    return { url, storageKey, bytes: blob.size, mimeType: blob.type || "application/octet-stream", ...meta };
}

export async function resolveMediaUrl(storageKey?: string, fallback = "") {
    if (!storageKey) return fallback;
    const cached = objectUrls.get(storageKey);
    if (cached) return cached;
    const blob = await getMediaBlob(storageKey);
    if (!blob) return fallback;
    return objectUrl(storageKey, blob);
}

export const getMediaBlob = readWorkspaceMedia;

function objectUrl(storageKey: string, blob: Blob) {
    const existing = objectUrls.get(storageKey);
    if (existing) URL.revokeObjectURL(existing);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

export async function setMediaBlob(storageKey: string, blob: Blob) {
    await writeWorkspaceMedia(storageKey, blob);
    return objectUrl(storageKey, blob);
}

export function cleanupUnusedMedia(usedData: unknown) {
    const usedKeys = collectMediaStorageKeys(usedData);
    for (const [key, url] of objectUrls) {
        if (usedKeys.has(key)) continue;
        URL.revokeObjectURL(url);
        objectUrls.delete(key);
    }
}

function readVideoMeta(url: string) {
    return new Promise<{ width: number; height: number; durationMs?: number }>((resolve) => {
        const video = document.createElement("video");
        const done = () => resolve({ width: video.videoWidth || 1280, height: video.videoHeight || 720, durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined });
        video.onloadedmetadata = done;
        video.onerror = done;
        video.src = url;
    });
}

function readAudioMeta(url: string) {
    return new Promise<{ durationMs?: number }>((resolve) => {
        const audio = document.createElement("audio");
        const done = () => resolve({ durationMs: Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : undefined });
        audio.onloadedmetadata = done;
        audio.onerror = done;
        audio.src = url;
    });
}
