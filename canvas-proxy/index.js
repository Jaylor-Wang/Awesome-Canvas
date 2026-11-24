#!/usr/bin/env node
import crypto from "node:crypto";
import dns from "node:dns/promises";
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import net from "node:net";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const pkg = createRequire(import.meta.url)("./package.json");

export const DEFAULT_ALLOWED_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"];
export const DEFAULT_MAX_BODY_BYTES = 50 * 1024 * 1024;
const MAX_REDIRECTS = 5;

/** Headers that describe the hop to this proxy rather than the upstream request. */
const SKIP_REQUEST_HEADERS = new Set([
    "host",
    "connection",
    "content-length",
    "accept-encoding",
    "origin",
    "referer",
    "sec-fetch-dest",
    "sec-fetch-mode",
    "sec-fetch-site",
    "x-canvas-proxy-token",
]);
/** Sensitive auth headers that must be stripped when following a cross-origin redirect. */
const CROSS_ORIGIN_STRIP_HEADERS = new Set([
    "authorization",
    "proxy-authorization",
    "cookie",
    "x-api-key",
    "x-goog-api-key",
    "api-key",
]);
/** Hop-by-hop response headers that must not be forwarded verbatim. */
const SKIP_RESPONSE_HEADERS = new Set(["transfer-encoding", "connection", "keep-alive"]);

class ProxyHttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function readArg(args, name, fallback) {
    const index = args.indexOf(`--${name}`);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function readRepeatedArgs(args, name) {
    const values = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === `--${name}` && args[i + 1]) {
            values.push(args[i + 1]);
            i += 1;
        }
    }
    return values;
}

function safeTokenEquals(candidate, expected) {
    if (!candidate || !expected) return false;
    const a = Buffer.from(candidate);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

function corsHeadersFor(origin, allowAllOrigins) {
    const headers = {
        "access-control-allow-methods": "*",
        "access-control-allow-headers": "*",
        "access-control-expose-headers": "*",
        "access-control-max-age": "86400",
    };
    if (allowAllOrigins) {
        headers["access-control-allow-origin"] = origin || "*";
        if (origin) headers.vary = "Origin";
    } else if (origin) {
        headers["access-control-allow-origin"] = origin;
        headers.vary = "Origin";
    }
    return headers;
}

function isPrivateIpv4(ip) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
}

function isPrivateIp(address) {
    const clean = address.toLowerCase().replace(/^\[|\]$/g, "");
    const ipType = net.isIP(clean);
    if (ipType === 4) return isPrivateIpv4(clean);
    if (ipType === 6) {
        if (clean === "::" || clean === "::1") return true;
        if (clean.startsWith("fc") || clean.startsWith("fd")) return true;
        if (/^fe[89ab]/.test(clean)) return true;
        if (clean.startsWith("ff")) return true;
        const mappedMatch = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(clean);
        if (mappedMatch) return isPrivateIpv4(mappedMatch[1]);
        const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(clean);
        if (mappedHex) {
            const hi = Number.parseInt(mappedHex[1], 16);
            const lo = Number.parseInt(mappedHex[2], 16);
            return isPrivateIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
        }
        return false;
    }
    return true;
}

export async function resolveSafeTarget(targetUrl, { allowPrivate = false, lookup = dns.lookup } = {}) {
    let parsed;
    try {
        parsed = new URL(targetUrl);
    } catch {
        throw new ProxyHttpError(400, "invalid target url");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new ProxyHttpError(400, "only http and https targets are allowed");
    }
    if (allowPrivate) {
        return { url: parsed.toString(), parsed, address: null, family: null };
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")) {
        throw new ProxyHttpError(403, "loopback and private network targets are blocked");
    }
    const ipFamily = net.isIP(hostname);
    if (ipFamily) {
        if (isPrivateIp(hostname)) {
            throw new ProxyHttpError(403, "loopback and private network targets are blocked");
        }
        return { url: parsed.toString(), parsed, address: hostname, family: ipFamily };
    }

    let records;
    try {
        records = await lookup(hostname, { all: true });
    } catch {
        throw new ProxyHttpError(502, `failed to resolve host: ${hostname}`);
    }
    if (!Array.isArray(records) || records.length === 0) {
        throw new ProxyHttpError(502, `failed to resolve host: ${hostname}`);
    }
    for (const record of records) {
        if (isPrivateIp(record.address)) {
            throw new ProxyHttpError(403, "loopback and private network targets are blocked");
        }
    }
    const pinned = records[0];
    return {
        url: parsed.toString(),
        parsed,
        address: pinned.address,
        family: pinned.family || net.isIP(pinned.address) || 4,
    };
}

export async function assertSafeTarget(targetUrl, options = {}) {
    const resolved = await resolveSafeTarget(targetUrl, options);
    return resolved.url;
}

function readBody(req, maxBodyBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let rejected = false;
        req.on("data", (chunk) => {
            if (rejected) return;
            total += chunk.length;
            if (total > maxBodyBytes) {
                rejected = true;
                reject(new ProxyHttpError(413, `request body exceeds limit (${maxBodyBytes} bytes)`));
                req.resume();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => {
            if (!rejected) resolve(Buffer.concat(chunks));
        });
        req.on("error", (err) => {
            if (!rejected) reject(err);
        });
    });
}

function readTarget(url) {
    const raw = url.slice(1);
    // decodeURI undoes the escaping browsers apply to the path while keeping intentional encodeURIComponent escapes.
    let target = raw;
    try {
        target = decodeURI(raw);
    } catch {
        // Malformed escape sequence: forward the raw form instead of failing.
    }
    // Some clients collapse the "//" in the embedded target URL, so restore it before parsing.
    target = target.replace(/^(https?:)\/*/i, "$1//");
    return /^https?:\/\/[^/]/i.test(target) ? target : "";
}

function requestHeaders(req) {
    const headers = {};
    for (const [key, value] of Object.entries(req.headers)) {
        if (SKIP_REQUEST_HEADERS.has(key) || value === undefined) continue;
        headers[key] = Array.isArray(value) ? value.join(", ") : value;
    }
    return headers;
}

function responseHeaders(upstream, corsHeaders) {
    const headers = { ...corsHeaders };
    for (const [key, value] of Object.entries(upstream.headers)) {
        if (value === undefined) continue;
        const lower = key.toLowerCase();
        if (SKIP_RESPONSE_HEADERS.has(lower) || lower.startsWith("access-control-")) continue;
        headers[lower] = value;
    }
    return headers;
}

function sendJson(res, status, payload, corsHeaders = {}) {
    res.writeHead(status, { ...corsHeaders, "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(payload));
}

function logForward(method, target, outcome, startedAt) {
    console.log(`${new Date().toLocaleTimeString()} ${method} ${target} -> ${outcome} ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
}

function createPinnedLookup(address, family) {
    return (_hostname, opts, cb) => {
        const callback = typeof opts === "function" ? opts : cb;
        const all = typeof opts === "object" && opts !== null && Boolean(opts.all);
        if (all) {
            callback(null, [{ address, family }]);
            return;
        }
        callback(null, address, family);
    };
}

function stripHeaders(headers, namesToStrip) {
    const next = {};
    for (const [key, value] of Object.entries(headers)) {
        if (namesToStrip.has(key.toLowerCase())) continue;
        next[key] = value;
    }
    return next;
}

function sendUpstreamRequest(resolvedTarget, { method, headers, body, signal, requestImpl }) {
    return new Promise((resolve, reject) => {
        const { parsed, address, family } = resolvedTarget;
        const cleanHostname = parsed.hostname.replace(/^\[|\]$/g, "");
        const isHttps = parsed.protocol === "https:";
        const requester = requestImpl || (isHttps ? httpsRequest : httpRequest);
        const reqOptions = {
            protocol: parsed.protocol,
            hostname: cleanHostname,
            port: parsed.port || undefined,
            path: `${parsed.pathname}${parsed.search}`,
            method,
            headers,
            ...(address ? { lookup: createPinnedLookup(address, family) } : {}),
            ...(signal ? { signal } : {}),
        };

        const upstreamReq = requester(reqOptions, (upstreamRes) => {
            resolve(upstreamRes);
        });
        upstreamReq.on("error", (err) => {
            reject(err);
        });
        if (body && body.length > 0) {
            upstreamReq.write(body);
        }
        upstreamReq.end();
    });
}

export async function requestWithSafeRedirects(initialUrl, init, safetyOptions = {}) {
    let currentTarget = await resolveSafeTarget(initialUrl, safetyOptions);
    let currentMethod = init.method || "GET";
    let currentHeaders = { ...(init.headers || {}) };
    let currentBody = init.body;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const upstreamRes = await sendUpstreamRequest(currentTarget, {
            method: currentMethod,
            headers: currentHeaders,
            body: currentBody,
            signal: init.signal,
            requestImpl: safetyOptions.requestImpl,
        });
        const statusCode = upstreamRes.statusCode || 502;
        if (statusCode >= 300 && statusCode < 400) {
            const rawLocation = upstreamRes.headers.location;
            const location = Array.isArray(rawLocation) ? rawLocation[0] : rawLocation;
            if (!location) return upstreamRes;
            // Drain redirect response body before following next hop so sockets can be reused cleanly.
            upstreamRes.resume();
            if (hop === MAX_REDIRECTS) {
                throw new ProxyHttpError(502, "too many redirects");
            }
            const nextUrl = new URL(location, currentTarget.url).toString();
            const nextTarget = await resolveSafeTarget(nextUrl, safetyOptions);
            if (nextTarget.parsed.origin !== currentTarget.parsed.origin) {
                currentHeaders = stripHeaders(currentHeaders, CROSS_ORIGIN_STRIP_HEADERS);
            }
            if (statusCode === 303 || ((statusCode === 301 || statusCode === 302) && currentMethod === "POST")) {
                currentMethod = "GET";
                currentBody = undefined;
                currentHeaders = stripHeaders(currentHeaders, new Set(["content-type", "content-length"]));
            }
            currentTarget = nextTarget;
            continue;
        }
        return upstreamRes;
    }
    throw new ProxyHttpError(502, "too many redirects");
}

async function forward(req, res, target, corsHeaders, options) {
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req, options.maxBodyBytes);
    const controller = new AbortController();
    const abortUpstream = () => {
        if (!res.writableEnded) controller.abort();
    };
    res.on("close", abortUpstream);
    let upstream;
    try {
        upstream = await requestWithSafeRedirects(
            target,
            { method: req.method, headers: requestHeaders(req), body, signal: controller.signal },
            { allowPrivate: options.allowPrivate, lookup: options.lookup, requestImpl: options.requestImpl },
        );
    } catch (error) {
        res.off("close", abortUpstream);
        throw error;
    }
    const status = upstream.statusCode || 502;
    // Logged as soon as the status line arrives, so a long SSE stream still shows up immediately.
    res.writeHead(status, responseHeaders(upstream, corsHeaders));
    upstream.on("error", () => {
        if (!res.destroyed) res.destroy();
    });
    res.on("close", () => {
        if (!upstream.destroyed) upstream.destroy();
    });
    upstream.pipe(res);
    return status;
}

export function createProxyServer(options = {}) {
    const allowedOrigins = new Set(options.allowedOrigins || DEFAULT_ALLOWED_ORIGINS);
    const allowAllOrigins = Boolean(options.allowAllOrigins);
    const allowPrivate = Boolean(options.allowPrivate);
    const token = options.token || "";
    const maxBodyBytes = Number.isFinite(options.maxBodyBytes) && options.maxBodyBytes > 0 ? options.maxBodyBytes : DEFAULT_MAX_BODY_BYTES;
    const lookup = options.lookup || dns.lookup;
    const requestImpl = options.requestImpl;
    const quiet = Boolean(options.quiet);

    return createServer((req, res) => {
        const origin = req.headers.origin;
        if (origin && !allowAllOrigins && !allowedOrigins.has(origin)) {
            sendJson(res, 403, { error: "origin not allowed" });
            return;
        }
        const corsHeaders = corsHeadersFor(origin, allowAllOrigins);

        if (req.method === "OPTIONS") {
            res.writeHead(204, corsHeaders);
            res.end();
            return;
        }

        if (token) {
            const provided = String(req.headers["x-canvas-proxy-token"] || "");
            if (!safeTokenEquals(provided, token)) {
                sendJson(res, 401, { error: "invalid proxy token" }, corsHeaders);
                return;
            }
        }

        const target = readTarget(req.url || "/");
        if (!target) {
            sendJson(res, 200, { app: "awesome-canvas", proxy: pkg.name, version: pkg.version, usage: "/<full-target-url>" }, corsHeaders);
            return;
        }

        const startedAt = Date.now();
        const method = req.method || "GET";
        forward(req, res, target, corsHeaders, { allowPrivate, maxBodyBytes, lookup, requestImpl })
            .then((status) => {
                if (!quiet) logForward(method, target, status, startedAt);
            })
            .catch((error) => {
                const status = error instanceof ProxyHttpError ? error.status : 502;
                const reason = error instanceof Error ? error.message : String(error);
                if (!quiet) logForward(method, target, `failed (${reason})`, startedAt);
                if (res.headersSent) {
                    res.destroy();
                    return;
                }
                sendJson(res, status, { error: reason }, corsHeaders);
            });
    });
}

function isMainModule() {
    if (!process.argv[1]) return false;
    try {
        return import.meta.url === pathToFileURL(process.argv[1]).href;
    } catch {
        return false;
    }
}

if (isMainModule()) {
    const args = process.argv.slice(2);
    if (args.includes("--help") || args.includes("-h")) {
        console.log(
            `${pkg.name} v${pkg.version}\n\nUsage: npx ${pkg.name}@latest [--port 23210] [--host 127.0.0.1] [--allow-origin <origin>] [--token <secret>] [--max-body-mb 50] [--allow-private] [--allow-all-origins]\n\nForwards http://<host>:<port>/<full-target-url> to <full-target-url> with restricted CORS & SSRF protection.`,
        );
        process.exit(0);
    }

    const port = Number(readArg(args, "port", process.env.PORT || 23210));
    const host = readArg(args, "host", process.env.HOST || "127.0.0.1");
    const envOrigins = (process.env.CANVAS_PROXY_ALLOWED_ORIGINS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    const cliOrigins = readRepeatedArgs(args, "allow-origin");
    const allowedOrigins = [...DEFAULT_ALLOWED_ORIGINS, ...envOrigins, ...cliOrigins];
    const allowAllOrigins = args.includes("--allow-all-origins");
    const allowPrivate = args.includes("--allow-private");
    const token = readArg(args, "token", process.env.CANVAS_PROXY_TOKEN || "");
    const maxBodyMb = Number(readArg(args, "max-body-mb", ""));
    const maxBodyBytes = Number.isFinite(maxBodyMb) && maxBodyMb > 0 ? Math.floor(maxBodyMb * 1024 * 1024) : Number(process.env.CANVAS_PROXY_MAX_BODY_BYTES) || DEFAULT_MAX_BODY_BYTES;

    createProxyServer({ allowedOrigins, allowAllOrigins, allowPrivate, token, maxBodyBytes }).listen(port, host, () => {
        console.log(`${pkg.name} v${pkg.version} listening on http://${host}:${port}`);
        console.log(`Fill this address into Awesome Canvas → 配置 → 本地代理: http://${host}:${port}`);
    });
}
