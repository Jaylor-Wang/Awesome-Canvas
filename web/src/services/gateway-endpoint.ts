import { RUNTIME_GATEWAY_URL } from "@/constant/runtime-config";

export const DEFAULT_GATEWAY_ENDPOINT = "http://127.0.0.1:17371";
export const GATEWAY_ENDPOINT_STORAGE_KEY = "canvas-agent-url";
export const GATEWAY_TOKEN_STORAGE_KEY = "canvas-agent-token";

const listeners = new Set<() => void>();
let activeEndpoint: string | undefined;

export function normalizeGatewayEndpoint(raw: string): string {
    const trimmed = raw.trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    if (trimmed.startsWith("/")) return /^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(trimmed) ? trimmed : "";
    if (/^\d{1,5}$/.test(trimmed)) {
        const port = Number(trimmed);
        return port >= 1 && port <= 65535 ? `http://127.0.0.1:${port}` : "";
    }
    if (trimmed.includes("://") && !/^https?:\/\//i.test(trimmed)) return "";
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
        const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
        return `${parsed.origin}${path}`;
    } catch {
        return "";
    }
}

export function getDefaultGatewayEndpoint(): string {
    return normalizeGatewayEndpoint(RUNTIME_GATEWAY_URL) || DEFAULT_GATEWAY_ENDPOINT;
}

export function getGatewayEndpoint(): string {
    if (activeEndpoint !== undefined) return activeEndpoint;
    const stored = typeof localStorage !== "undefined" ? normalizeGatewayEndpoint(localStorage.getItem(GATEWAY_ENDPOINT_STORAGE_KEY) || "") : "";
    return (activeEndpoint = stored || getDefaultGatewayEndpoint());
}

export function setGatewayEndpoint(raw: string, options?: { notify?: boolean }): string {
    const normalized = normalizeGatewayEndpoint(raw);
    const next = normalized || getDefaultGatewayEndpoint();
    getGatewayEndpoint();
    if (typeof localStorage !== "undefined") {
        if (normalized) localStorage.setItem(GATEWAY_ENDPOINT_STORAGE_KEY, normalized);
        else localStorage.removeItem(GATEWAY_ENDPOINT_STORAGE_KEY);
        localStorage.removeItem(GATEWAY_TOKEN_STORAGE_KEY);
    }
    if (options?.notify !== false) {
        activeEndpoint = next;
        listeners.forEach((listener) => listener());
    }
    return next;
}

export function subscribeGatewayEndpointChange(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function resolveGatewayWsUrl(endpoint: string, path: string): string {
    const cleanEndpoint = endpoint.replace(/\/+$/, "");
    if (cleanEndpoint.startsWith("/") && typeof window !== "undefined") {
        const absolute = new URL(cleanEndpoint, window.location.origin).toString().replace(/\/+$/, "");
        return `${absolute.replace(/^http/i, "ws")}${path}`;
    }
    return `${cleanEndpoint.replace(/^http/i, "ws")}${path}`;
}

export function formatGatewayDisplayUrl(endpoint: string): string {
    if (endpoint.startsWith("/") && typeof window !== "undefined") {
        return new URL(endpoint, window.location.origin).toString().replace(/\/+$/, "");
    }
    return endpoint;
}
