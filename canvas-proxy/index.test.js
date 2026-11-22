import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { assertSafeTarget, createProxyServer } from "./index.js";

async function listenServer(server) {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return {
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
    };
}

test("assertSafeTarget blocks loopback, private, link-local, metadata and IPv4-mapped IPv6 targets", async () => {
    const blocked = [
        "http://127.0.0.1:17371/config",
        "http://localhost:3000/",
        "http://sub.localhost/secret",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/internal",
        "http://172.16.0.5/internal",
        "http://192.168.1.1/router",
        "http://[::1]:17371/config",
        "http://[::ffff:127.0.0.1]/config",
        "http://[fe80::1]/",
        "file:///etc/passwd",
    ];
    for (const url of blocked) {
        await assert.rejects(() => assertSafeTarget(url));
    }

    // DNS rebinding / private A record resolution must also be rejected
    await assert.rejects(() =>
        assertSafeTarget("https://rebind.example.com/v1", {
            lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }),
    );

    const safe = await assertSafeTarget("https://api.example.com/v1/images", {
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    assert.equal(safe, "https://api.example.com/v1/images");
});

test("proxy enforces origin allowlist, optional token, SSRF protection, and body size limit", async (t) => {
    const upstream = await listenServer(
        createServer((req, res) => {
            if (req.url === "/redirect-loopback") {
                res.writeHead(302, { location: "http://127.0.0.1:17371/config" });
                res.end();
                return;
            }
            const chunks = [];
            req.on("data", (c) => chunks.push(c));
            req.on("end", () => {
                res.writeHead(200, { "content-type": "application/json" });
                res.end(JSON.stringify({ method: req.method, path: req.url, body: Buffer.concat(chunks).toString("utf8") }));
            });
        }),
    );
    t.after(() => upstream.close());

    const secureProxy = await listenServer(createProxyServer({ token: "proxy-secret", maxBodyBytes: 32, quiet: true }));
    t.after(() => secureProxy.close());

    // Disallowed origin gets 403 and no ACAO header
    const badOrigin = await fetch(`${secureProxy.url}/`, { headers: { Origin: "https://evil.example" } });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.headers.get("access-control-allow-origin"), null);

    // Missing or wrong token gets 401
    const noToken = await fetch(`${secureProxy.url}/`, { headers: { Origin: "http://localhost:3000" } });
    assert.equal(noToken.status, 401);

    // Valid origin + token returns health payload with awesome-canvas brand
    const okRoot = await fetch(`${secureProxy.url}/`, {
        headers: { Origin: "http://localhost:3000", "x-canvas-proxy-token": "proxy-secret" },
    });
    assert.equal(okRoot.status, 200);
    assert.equal(okRoot.headers.get("access-control-allow-origin"), "http://localhost:3000");
    assert.equal((await okRoot.json()).app, "awesome-canvas");

    // Loopback SSRF blocked by default
    const ssrfRes = await fetch(`${secureProxy.url}/${upstream.url}/hello`, {
        headers: { Origin: "http://localhost:3000", "x-canvas-proxy-token": "proxy-secret" },
    });
    assert.equal(ssrfRes.status, 403);

    // Oversized body returns 413
    const bigBody = await fetch(`${secureProxy.url}/${upstream.url}/echo`, {
        method: "POST",
        headers: { Origin: "http://localhost:3000", "x-canvas-proxy-token": "proxy-secret" },
        body: "x".repeat(64),
    });
    assert.equal(bigBody.status, 413);

    // Normal forwarding works when private targets are explicitly opted in for testing
    const allowPrivateProxy = await listenServer(createProxyServer({ allowPrivate: true, quiet: true }));
    t.after(() => allowPrivateProxy.close());
    const forwarded = await fetch(`${allowPrivateProxy.url}/${upstream.url}/echo`, {
        method: "POST",
        headers: { Origin: "http://localhost:3000" },
        body: "hello",
    });
    assert.equal(forwarded.status, 200);
    assert.deepEqual(await forwarded.json(), { method: "POST", path: "/echo", body: "hello" });
});
