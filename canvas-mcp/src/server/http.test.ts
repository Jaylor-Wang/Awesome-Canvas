import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { CanvasSession } from "../canvas/session.js";
import { coreToolNames, toolNames } from "../canvas/schemas.js";
import type { CanvasAgentConfig } from "../config.js";
import { createHttpApp } from "./http.js";
import { resolveMcpToolNames } from "./mcp.js";

async function startTestServer(config: CanvasAgentConfig, storageRoot?: string) {
    let persisted: CanvasAgentConfig | null = null;
    const session = new CanvasSession({ getToolTimeoutMs: () => (config.timeoutSeconds || 60) * 1000 });
    const app = createHttpApp(config, session, {
        ...(storageRoot ? { storageRoot } : {}),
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

test("local workspace persists projects and generated files across gateway restarts", async () => {
    const root = await mkdtemp(join(tmpdir(), "canvas-workspace-"));
    const config = { url: "http://127.0.0.1:17371", token: "workspace-test-token" };
    const headers = { "x-canvas-agent-token": config.token };
    const project = { id: "canvas-a", title: "Disk canvas", nodes: [], connections: [] };
    const files = [
        { key: "text:canvas-a/output.txt", path: ["texts", "output.txt"], data: Buffer.from("生成结果"), mime: "text/plain" },
        { key: "image:canvas-a/output.png", path: ["images", "output.png"], data: Buffer.from([137, 80, 78, 71]), mime: "image/png" },
        { key: "video:canvas-a/output.mp4", path: ["videos", "output.mp4"], data: Buffer.from([0, 1, 2, 3]), mime: "video/mp4" },
        { key: "audio:legacy", path: [], data: Buffer.from([9, 8, 7]), mime: "audio/mpeg" },
    ];
    const mediaRoute = (key: string) => `/media?key=${encodeURIComponent(key)}`;
    const withServer = async (run: (url: string) => Promise<void>) => {
        const server = await startTestServer(config, root);
        try {
            await run(`${server.baseUrl}/api/storage`);
        } finally {
            await server.close();
        }
    };
    try {
        await withServer(async (url) => {
            assert.equal((await fetch(`${url}/canvas`)).status, 401);
            assert.equal((await fetch(`${url}/canvas`, { headers: { ...headers, Origin: "https://example.invalid" } })).status, 403);
            assert.equal((await fetch(`${url}${mediaRoute("image:../out.png")}`, { headers })).status, 400);
            const { revision } = await (await fetch(`${url}/canvas`, { headers })).json() as { revision: string };
            const update = (state: unknown) => fetch(`${url}/canvas`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ revision, state }) });
            assert.equal((await update({ projects: [project], deletedProjects: [] })).status, 200);
            assert.equal((await update({ projects: [project], deletedProjects: [] })).status, 409);
            assert.deepEqual(JSON.parse(await readFile(join(root, project.id, "project.json"), "utf8")), project);
            for (const file of files) {
                const upload = await fetch(`${url}${mediaRoute(file.key)}`, { method: "POST", headers: { ...headers, "content-type": "application/octet-stream", "x-canvas-media-type": file.mime }, body: new Uint8Array(file.data) });
                assert.equal(upload.status, 200);
                if (file.path.length) assert.deepEqual(await readFile(join(root, project.id, ...file.path)), file.data);
            }
        });
        await withServer(async (url) => {
            const response = await fetch(`${url}/canvas`, { headers });
            assert.equal(response.status, 200);
            const { state, projectRevisions } = (await response.json()) as { state: unknown; projectRevisions: Record<string, string> };
            assert.deepEqual(state, { projects: [project], deletedProjects: [] });
            assert.equal(typeof projectRevisions[project.id], "string");

            // One broken project directory/JSON must not break the workspace list or saving other healthy projects.
            const blockedId = "blocked-project";
            await mkdir(join(root, blockedId, "project.json"), { recursive: true });
            const brokenJsonId = "broken-json-project";
            await mkdir(join(root, brokenJsonId), { recursive: true });
            await writeFile(join(root, brokenJsonId, "project.json"), "{invalid-json");

            const partial = (await (await fetch(`${url}/canvas`, { headers })).json()) as {
                state: { projects: Array<{ id: string }> };
                errors?: Array<{ id: string; status: number }>;
            };
            assert.deepEqual(partial.state.projects.map((item) => item.id), [project.id]);
            assert.equal(partial.errors?.find((item) => item.id === blockedId)?.status, 409);
            assert.equal(partial.errors?.some((item) => item.id === brokenJsonId), true);
            assert.equal((await fetch(`${url}/canvas/project?id=${blockedId}`, { headers })).status, 409);

            // Per-project save succeeds for healthy projects despite other broken projects, and enforces per-project revisions.
            const updatedProject = { ...project, title: "Updated disk canvas" };
            const saveHealthy = await fetch(`${url}/canvas/project`, {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ project: updatedProject, revision: projectRevisions[project.id] }),
            });
            assert.equal(saveHealthy.status, 200);
            const { revision: nextProjectRevision } = (await saveHealthy.json()) as { revision: string };
            assert.notEqual(nextProjectRevision, projectRevisions[project.id]);

            const staleSave = await fetch(`${url}/canvas/project`, {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ project: { ...project, title: "Stale window" }, revision: projectRevisions[project.id] }),
            });
            assert.equal(staleSave.status, 409);
            assert.equal(((await staleSave.json()) as { code?: string }).code, "PROJECT_CONFLICT");

            const replay = await fetch(`${url}/canvas/project`, {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ project: updatedProject, revision: projectRevisions[project.id] }),
            });
            assert.equal(replay.status, 200);
            assert.equal(((await replay.json()) as { revision: string }).revision, nextProjectRevision);

            await withServer(async (restartedUrl) => {
                const restored = await fetch(`${restartedUrl}/canvas/project?id=${project.id}`, { headers });
                assert.equal(restored.status, 200);
                assert.equal(((await restored.json()) as { revision: string }).revision, nextProjectRevision);
            });

            await rm(join(root, blockedId), { recursive: true });
            await rm(join(root, brokenJsonId), { recursive: true });
            const blockedWrite = join(root, project.id, "videos", "blocked.mp4");
            await mkdir(blockedWrite);
            const failed = await fetch(`${url}${mediaRoute("video:canvas-a/blocked.mp4")}`, { method: "POST", headers: { ...headers, "content-type": "application/octet-stream" }, body: new Uint8Array([1]) });
            assert.equal(failed.status, 409);
            const deleted = await fetch(`${url}/canvas/delete`, {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ deletions: [{ id: project.id, deletedAt: "2026-12-02" }] }),
            });
            assert.equal(deleted.status, 200);
            const saveDeleted = await fetch(`${url}/canvas/project`, {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ project: updatedProject, revision: nextProjectRevision }),
            });
            assert.equal(saveDeleted.status, 409);
            assert.equal(((await saveDeleted.json()) as { code?: string }).code, "PROJECT_DELETED");
            const persisted = (await (await fetch(`${url}/canvas`, { headers })).json()) as { state: { projects: unknown[] } };
            assert.deepEqual(persisted.state.projects, []);
            assert.deepEqual(JSON.parse(await readFile(join(root, project.id, "project.json"), "utf8")), updatedProject);
            for (const file of files) {
                const download = await fetch(`${url}${mediaRoute(file.key)}`, { headers });
                assert.equal(download.status, 200);
                assert.equal(download.headers.get("content-type")?.split(";")[0], file.mime);
                assert.deepEqual(Buffer.from(await download.arrayBuffer()), file.data);
            }
        });
    } finally {
        await rm(root, { recursive: true, force: true });
    }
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
