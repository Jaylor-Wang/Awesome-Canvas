import { nanoid } from "nanoid";
import { getGatewayEndpoint, subscribeGatewayEndpointChange } from "./gateway-endpoint";

export const KEEPALIVE_MAX_BYTES = 60 * 1024;

let cachedEndpoint = "";
let cachedToken: string | undefined;
let tokenRequest: Promise<string> | undefined;
const textEncoder = new TextEncoder();

function clearCachedToken() {
    cachedToken = undefined;
    tokenRequest = undefined;
}

subscribeGatewayEndpointChange(clearCachedToken);

function getToken(endpoint: string) {
    if (cachedEndpoint !== endpoint) {
        cachedEndpoint = endpoint;
        clearCachedToken();
    }
    if (cachedToken) return Promise.resolve(cachedToken);
    if (!tokenRequest) {
        const pending = fetch(`${endpoint}/config`, { cache: "no-store" })
            .then(async (response) => {
                if (!response.ok) throw await parseError(response);
                const config = await response.json();
                if (typeof config.token !== "string" || !config.token) throw new Error("Missing local workspace credentials");
                const token = config.token as string;
                if (tokenRequest === pending) cachedToken = token;
                return token;
            })
            .finally(() => {
                if (tokenRequest === pending) tokenRequest = undefined;
            });
        tokenRequest = pending;
    }
    return tokenRequest;
}

async function parseError(response: Response) {
    const body = await response.json().catch(() => null);
    return new WorkspaceStorageError(response.status, body?.error || `Local workspace request failed (${response.status})`, typeof body?.code === "string" ? body.code : undefined);
}

async function handleResponse(response: Response, endpoint: string, missingAllowed = false) {
    if (response.status === 401 && cachedEndpoint === endpoint) clearCachedToken();
    if (!response.ok && !(missingAllowed && response.status === 404)) throw await parseError(response);
    return response;
}

async function request(path: string, init?: RequestInit, missingAllowed = false) {
    const endpoint = getGatewayEndpoint();
    const token = await getToken(endpoint);
    const headers = new Headers(init?.headers);
    headers.set("x-canvas-agent-token", token);
    const response = await fetch(`${endpoint}/api/storage${path}`, { ...init, headers, cache: "no-store" });
    return handleResponse(response, endpoint, missingAllowed);
}

export class WorkspaceStorageError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly code?: string,
    ) {
        super(message);
    }
}

export function hasCachedGatewayToken(): boolean {
    return Boolean(cachedToken && cachedEndpoint === getGatewayEndpoint());
}

export function getKeepalivePayloadBytes(data: unknown): number {
    if (data === undefined) return 0;
    try {
        return textEncoder.encode(JSON.stringify(data)).byteLength;
    } catch {
        return Number.POSITIVE_INFINITY;
    }
}

export function canSendKeepaliveSync(data: unknown): boolean {
    if (!hasCachedGatewayToken() || data === undefined) return false;
    return getKeepalivePayloadBytes(data) <= KEEPALIVE_MAX_BYTES;
}

export function workspaceJson<T>(path: string, data?: unknown, options?: { keepalive?: boolean }): Promise<T> {
    const endpoint = getGatewayEndpoint();
    if (options?.keepalive && data !== undefined && cachedToken && cachedEndpoint === endpoint) {
        const body = JSON.stringify(data);
        if (textEncoder.encode(body).byteLength <= KEEPALIVE_MAX_BYTES) {
            try {
                const headers = new Headers({ "content-type": "application/json", "x-canvas-agent-token": cachedToken });
                return fetch(`${endpoint}/api/storage${path}`, {
                    method: "POST",
                    headers,
                    body,
                    cache: "no-store",
                    keepalive: true,
                }).then(async (response) => (await handleResponse(response, endpoint)).json() as Promise<T>);
            } catch {
                // Fall back to standard async fetch if keepalive cannot be queued.
            }
        }
    }
    const init = data === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) };
    return request(path, init).then((response) => response.json() as Promise<T>);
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
