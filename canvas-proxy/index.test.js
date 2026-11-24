import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { PassThrough } from "node:stream";
import test from "node:test";

import { assertSafeTarget, createProxyServer, requestWithSafeRedirects, resolveSafeTarget } from "./index.js";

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

test("requestWithSafeRedirects pins validated DNS address and blocks redirect to loopback", async () => {
    const resolved = await resolveSafeTarget("https://public.example/start", {
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    assert.equal(resolved.address, "93.184.216.34");
    assert.equal(resolved.family, 4);

    let lookupCalls = 0;
    const rebindingLookup = async (hostname) => {
        lookupCalls += 1;
        if (lookupCalls === 1 && hostname === "rebind.example") {
            return [{ address: "93.184.216.34", family: 4 }];
        }
        return [{ address: "127.0.0.1", family: 4 }];
    };

    const transportCalls = [];
    const fakeRequest = (options, onResponse) => {
        transportCalls.push(options);
        const req = new EventEmitter();
        req.write = () => {};
        req.end = () => {
            // Prove the custom lookup bound to the transport always returns the pinned IP without re-invoking DNS.
            options.lookup(options.hostname, { all: false }, (err, addr, fam) => {
                assert.equal(err, null);
                assert.equal(addr, "93.184.216.34");
                assert.equal(fam, 4);
            });
            options.lookup(options.hostname, { all: true }, (err, records) => {
                assert.equal(err, null);
                assert.deepEqual(records, [{ address: "93.184.216.34", family: 4 }]);
            });
            const res = new PassThrough();
            res.statusCode = 302;
            res.headers = { location: "http://127.0.0.1:17371/config" };
            onResponse(res);
            res.end();
        };
        return req;
    };

    await assert.rejects(
        () =>
            requestWithSafeRedirects(
                "https://rebind.example/start",
                { method: "GET", headers: { authorization: "Bearer secret" } },
                { lookup: rebindingLookup, requestImpl: fakeRequest },
            ),
        (err) => err?.status === 403 && /loopback and private/i.test(err.message),
    );
    // DNS lookup ran once for hop 0; loopback literal on hop 1 was blocked before any 2nd transport call.
    assert.equal(lookupCalls, 1);
    assert.equal(transportCalls.length, 1);
    assert.equal(transportCalls[0].hostname, "rebind.example");
});

test("proxy strips sensitive auth headers on cross-origin redirects while preserving them on same-origin redirects", async (t) => {
    const serverB = await listenServer(
        createServer((req, res) => {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
                JSON.stringify({
                    server: "B",
                    path: req.url,
                    authorization: req.headers.authorization || null,
                    cookie: req.headers.cookie || null,
                    xApiKey: req.headers["x-api-key"] || null,
                    xGoogApiKey: req.headers["x-goog-api-key"] || null,
                    xTraceId: req.headers["x-trace-id"] || null,
                }),
            );
        }),
    );
    t.after(() => serverB.close());

    const serverA = await listenServer(
        createServer((req, res) => {
            if (req.url === "/redirect-cross") {
                res.writeHead(302, { location: `${serverB.url}/final` });
                res.end();
                return;
            }
            if (req.url === "/redirect-same") {
                res.writeHead(302, { location: "/same-final" });
                res.end();
                return;
            }
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
                JSON.stringify({
                    server: "A",
                    path: req.url,
                    authorization: req.headers.authorization || null,
                    xTraceId: req.headers["x-trace-id"] || null,
                }),
            );
        }),
    );
    t.after(() => serverA.close());

    const proxy = await listenServer(createProxyServer({ allowPrivate: true, quiet: true }));
    t.after(() => proxy.close());

    const crossRes = await fetch(`${proxy.url}/${serverA.url}/redirect-cross`, {
        headers: {
            Origin: "http://localhost:3000",
            Authorization: "Bearer upstream-secret",
            Cookie: "session=abc",
            "x-api-key": "secret-key",
            "x-goog-api-key": "gemini-key",
            "x-trace-id": "trace-123",
        },
    });
    assert.equal(crossRes.status, 200);
    assert.deepEqual(await crossRes.json(), {
        server: "B",
        path: "/final",
        authorization: null,
        cookie: null,
        xApiKey: null,
        xGoogApiKey: null,
        xTraceId: "trace-123",
    });

    const sameRes = await fetch(`${proxy.url}/${serverA.url}/redirect-same`, {
        headers: {
            Origin: "http://localhost:3000",
            Authorization: "Bearer upstream-secret",
            "x-trace-id": "trace-456",
        },
    });
    assert.equal(sameRes.status, 200);
    assert.deepEqual(await sameRes.json(), {
        server: "A",
        path: "/same-final",
        authorization: "Bearer upstream-secret",
        xTraceId: "trace-456",
    });
});
