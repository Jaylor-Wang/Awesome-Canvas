import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GATEWAY_ENDPOINT, GATEWAY_ENDPOINT_STORAGE_KEY, GATEWAY_TOKEN_STORAGE_KEY, getGatewayEndpoint, normalizeGatewayEndpoint, resolveGatewayWsUrl, setGatewayEndpoint } from "../gateway-endpoint";
import { canSendKeepaliveSync, workspaceJson } from "../workspace-storage";

describe("gateway endpoint & workspace storage", () => {
    beforeEach(() => {
        localStorage.clear();
        delete window.__RUNTIME_CONFIG__;
        setGatewayEndpoint("");
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        delete window.__RUNTIME_CONFIG__;
        localStorage.clear();
    });

    it("normalizes ports, URLs, and relative gateway paths", () => {
        expect(normalizeGatewayEndpoint("18000")).toBe("http://127.0.0.1:18000");
        expect(normalizeGatewayEndpoint("127.0.0.1:18000/")).toBe("http://127.0.0.1:18000");
        expect(normalizeGatewayEndpoint("/_gateway/")).toBe("/_gateway");
        expect(normalizeGatewayEndpoint("ftp://invalid")).toBe("");
        expect(normalizeGatewayEndpoint("/\\other-host/path")).toBe("");
        expect(normalizeGatewayEndpoint("/_gateway?query")).toBe("");
    });

    it("keeps existing tabs on their workspace until they reload", async () => {
        expect(getGatewayEndpoint()).toBe(DEFAULT_GATEWAY_ENDPOINT);
        localStorage.setItem(GATEWAY_ENDPOINT_STORAGE_KEY, "http://127.0.0.1:18080");
        expect(getGatewayEndpoint()).toBe(DEFAULT_GATEWAY_ENDPOINT);
        vi.resetModules();
        const reloaded = await import("../gateway-endpoint");
        expect(reloaded.getGatewayEndpoint()).toBe("http://127.0.0.1:18080");
        expect(reloaded.setGatewayEndpoint("18081", { notify: false })).toBe("http://127.0.0.1:18081");
        expect(reloaded.getGatewayEndpoint()).toBe("http://127.0.0.1:18080");
        expect(localStorage.getItem(GATEWAY_ENDPOINT_STORAGE_KEY)).toBe("http://127.0.0.1:18081");

        localStorage.setItem(GATEWAY_TOKEN_STORAGE_KEY, "old-token");
        setGatewayEndpoint("19000");
        expect(getGatewayEndpoint()).toBe("http://127.0.0.1:19000");
        expect(localStorage.getItem(GATEWAY_TOKEN_STORAGE_KEY)).toBeNull();
    });

    it("builds WebSocket URLs for both absolute endpoints and relative container proxy paths", () => {
        expect(resolveGatewayWsUrl("http://127.0.0.1:18000", "/canvas-bridge")).toBe("ws://127.0.0.1:18000/canvas-bridge");
        expect(resolveGatewayWsUrl("/_gateway", "/canvas-bridge")).toBe(`${window.location.origin.replace(/^http/i, "ws")}/_gateway/canvas-bridge`);
    });

    it("uses configured custom gateway endpoint and supports synchronous keepalive POST without GET", async () => {
        setGatewayEndpoint("http://127.0.0.1:18123");
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url === "http://127.0.0.1:18123/config") {
                return new Response(JSON.stringify({ ok: true, token: "tok-18123" }), { status: 200 });
            }
            return new Response(JSON.stringify({ ok: true, revision: "rev-2" }), { status: 200 });
        });
        vi.stubGlobal("fetch", fetchMock);

        await workspaceJson("/canvas/project", { project: { id: "p1" }, revision: null });
        expect(fetchMock).toHaveBeenNthCalledWith(1, "http://127.0.0.1:18123/config", expect.any(Object));
        expect(fetchMock).toHaveBeenNthCalledWith(2, "http://127.0.0.1:18123/api/storage/canvas/project", expect.objectContaining({ method: "POST" }));

        fetchMock.mockClear();
        expect(canSendKeepaliveSync({ project: { id: "p1" }, revision: "rev-2" })).toBe(true);
        const keepalivePromise = workspaceJson("/canvas/project", { project: { id: "p1" }, revision: "rev-2" }, { keepalive: true });
        // Synchronously dispatched fetch with keepalive: true and cached token, no /config or GET round-trip.
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith("http://127.0.0.1:18123/api/storage/canvas/project", expect.objectContaining({ method: "POST", keepalive: true }));
        await keepalivePromise;
    });
});
