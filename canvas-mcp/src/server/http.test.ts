import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { CanvasSession } from "../canvas/session.js";
import { coreToolNames, toolNames } from "../canvas/schemas.js";
import type { CanvasAgentConfig } from "../config.js";
import { createHttpApp } from "./http.js";
import { resolveMcpToolNames } from "./mcp.js";

async function startTestServer(config: CanvasAgentConfig) {
    let persisted: CanvasAgentConfig | null = null;
    const session = new CanvasSession({ getToolTimeoutMs: () => (config.timeoutSeconds || 60) * 1000 });
    const app = createHttpApp(config, session, {
        readConfig: () => config,
        persistConfig: (next) => {
            persisted = structuredClone(next);
        },
    });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    const { port } = server.address() as AddressInfo;
    return {
        baseUrl: `http://127.0.0.1:${port}`,
        getPersisted: () => persisted,
        close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
    };
}

test("HTTP gateway blocks disallowed Origin on /config and never auto-whitelists it", async (t) => {
    const config: CanvasAgentConfig = {
        url: "http://127.0.0.1:17371",
        token: "secret-test-token",
        mode: "core",
        timeoutSeconds: 60,
        origins: [],
    };
    const srv = await startTestServer(config);
    t.after(() => srv.close());

    const evilConfigRes = await fetch(`${srv.baseUrl}/config`, {
        headers: { Origin: "https://evil.example" },
    });
    assert.equal(evilConfigRes.status, 403);
    assert.equal(evilConfigRes.headers.get("access-control-allow-origin"), null);
    assert.deepEqual(config.origins, []);

    // Even if an attacker guesses or holds a token, disallowed Origin is rejected and not persisted.
    const evilApiRes = await fetch(`${srv.baseUrl}/api/config`, {
        headers: { Origin: "https://evil.example", "x-canvas-agent-token": config.token },
    });
    assert.equal(evilApiRes.status, 403);
    assert.deepEqual(config.origins, []);
    assert.equal(srv.getPersisted(), null);

    // Default localhost origin is permitted.
    const localRes = await fetch(`${srv.baseUrl}/config`, {
        headers: { Origin: "http://localhost:3000" },
    });
    assert.equal(localRes.status, 200);
    assert.equal(localRes.headers.get("access-control-allow-origin"), "http://localhost:3000");
    const body = (await localRes.json()) as { token: string; mode: string; timeoutSeconds: number };
    assert.equal(body.token, config.token);
});

test("HTTP gateway updates mode/timeoutSeconds and returns 409 for unknown /canvas/result", async (t) => {
    const config: CanvasAgentConfig = {
        url: "http://127.0.0.1:17371",
        token: "secret-test-token",
        mode: "core",
        timeoutSeconds: 60,
    };
    const srv = await startTestServer(config);
    t.after(() => srv.close());

    const unauth = await fetch(`${srv.baseUrl}/api/config`);
    assert.equal(unauth.status, 401);

    const updateRes = await fetch(`${srv.baseUrl}/api/config`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "x-canvas-agent-token": config.token,
        },
        body: JSON.stringify({ mode: "all", timeoutSeconds: 185 }),
    });
    assert.equal(updateRes.status, 200);
    const updated = (await updateRes.json()) as { mode: string; timeoutSeconds: number };
    assert.equal(updated.mode, "all");
    assert.equal(updated.timeoutSeconds, 180);
    assert.equal(config.timeoutSeconds, 180);
    assert.equal(srv.getPersisted()?.mode, "all");

    const staleResult = await fetch(`${srv.baseUrl}/canvas/result?clientId=c1`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "x-canvas-agent-token": config.token,
        },
        body: JSON.stringify({ requestId: "missing-req", result: {} }),
    });
    assert.equal(staleResult.status, 409);
});

test("resolveMcpToolNames applies precedence CLI > env > config.mode", () => {
    assert.deepEqual(resolveMcpToolNames({ mode: "all" }, ["--core"], {}), coreToolNames);
    assert.deepEqual(resolveMcpToolNames({ mode: "core" }, ["--all"], {}), toolNames);
    assert.deepEqual(resolveMcpToolNames({ mode: "core" }, [], { CANVAS_MCP_MODE: "all" }), toolNames);
    assert.deepEqual(resolveMcpToolNames({ mode: "all" }, [], { CANVAS_MCP_MODE: "core" }), coreToolNames);
    assert.deepEqual(resolveMcpToolNames({ mode: "all" }, [], {}), toolNames);
    assert.deepEqual(resolveMcpToolNames({ mode: "core" }, [], {}), coreToolNames);
    assert.deepEqual(resolveMcpToolNames({}, [], {}), coreToolNames);
});
