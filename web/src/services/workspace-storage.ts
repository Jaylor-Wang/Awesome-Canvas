import { nanoid } from "nanoid";

const endpoint = "http://127.0.0.1:17371";
let tokenRequest: Promise<string> | undefined;

function getToken() {
    return (tokenRequest ??= fetch(`${endpoint}/config`, { cache: "no-store" })
        .then(async (response) => {
            if (!response.ok) throw new Error("Local workspace gateway unavailable");
            const config = await response.json();
            if (typeof config.token !== "string" || !config.token) throw new Error("Missing local workspace credentials");
            return config.token as string;
        })
        .catch((error) => {
            tokenRequest = undefined;
            throw error;
        }));
}

async function request(path: string, init?: RequestInit, missingAllowed = false) {
    const token = await getToken();
    const headers = new Headers(init?.headers);
    headers.set("x-canvas-agent-token", token);
    const response = await fetch(`${endpoint}/api/storage${path}`, { ...init, headers, cache: "no-store" });
    if (response.status === 401) tokenRequest = undefined;
    if (!response.ok && !(missingAllowed && response.status === 404)) {
        const body = await response.json().catch(() => null);
        throw new WorkspaceStorageError(response.status, body?.error || `Local workspace request failed (${response.status})`);
    }
    return response;
}

export class WorkspaceStorageError extends Error {
    constructor(
        readonly status: number,
        message: string,
    ) {
        super(message);
    }
}

export async function workspaceJson<T>(path: string, data?: unknown): Promise<T> {
    const init = data === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) };
    return (await request(path, init)).json();
}

const mimeExtensions: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/bmp": "bmp",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/ogg": "ogv",
    "video/x-matroska": "mkv",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/ogg": "ogg",
    "audio/webm": "weba",
    "audio/flac": "flac",
    "audio/aac": "aac",
    "audio/opus": "opus",
    "audio/pcm": "pcm",
    "text/plain": "txt",
    "text/markdown": "md",
};

export function createWorkspaceMediaKey(kind: string, mimeType: string, projectId?: string) {
    const mime = mimeType.split(";")[0]?.toLowerCase() || "";
    const extension = Object.hasOwn(mimeExtensions, mime) ? mimeExtensions[mime] : "bin";
    return `${kind}:${projectId ? `${projectId}/` : ""}${nanoid()}.${extension}`;
}

export async function readWorkspaceMedia(key: string): Promise<Blob | null> {
    const response = await request(`/media?key=${encodeURIComponent(key)}`, undefined, true);
    return response.ok ? response.blob() : null;
}

export async function writeWorkspaceMedia(key: string, blob: Blob, signal?: AbortSignal) {
    await request(`/media?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "content-type": "application/octet-stream", "x-canvas-media-type": blob.type }, body: blob, signal });
}

export async function writeGeneratedText(projectId: string, text: string, signal?: AbortSignal) {
    const key = createWorkspaceMediaKey("text", "text/plain", projectId);
    await writeWorkspaceMedia(key, new Blob([text], { type: "text/plain" }), signal);
    return key;
}
