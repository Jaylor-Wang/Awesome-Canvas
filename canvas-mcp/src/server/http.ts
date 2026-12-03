import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer } from "ws";

import { AGENT_PROTOCOL_VERSION, CanvasSession } from "../canvas/session.js";
import { DEFAULT_PORT, ensureSiteWorkspace, isAllowedOrigin, loadConfig, saveConfig, type CanvasAgentConfig } from "../config.js";
import { logger } from "../utils/logger.js";
import { checkVersions } from "../version-check.js";
import { createWorkspaceStorage } from "./workspace-storage.js";

export type HttpAppOptions = {
    readConfig?: () => CanvasAgentConfig;
    persistConfig?: (config: CanvasAgentConfig) => void;
    storageRoot?: string;
};

/** 构建 Canvas MCP HTTP 应用实例，便于服务启动与单测复用。 */
export function createHttpApp(config: CanvasAgentConfig, session: CanvasSession, options?: HttpAppOptions) {
    const readConfig = options?.readConfig || (() => loadConfig(false));
    const persistConfig = options?.persistConfig || saveConfig;
    const app = express();
    app.disable("x-powered-by");
    app.use(express.json({ limit: "30mb" }));

    app.use((req, res, next) => {
        if (!logger.enabled) return next();
        const startedAt = Date.now();
        const url = requestUrl(req, config);
        res.on("finish", () => {
            if (req.method === "OPTIONS" || (res.statusCode < 400 && ["/health", "/canvas/state", "/canvas/activate"].includes(url.pathname))) return;
            logger.debug(`HTTP ${req.method} ${url.pathname}`, { status: res.statusCode, durationMs: Date.now() - startedAt });
        });
        next();
    });

    app.use((req, res, next) => {
        if (!setCors(req, res, config)) return void res.status(403).json({ ok: false, error: "origin not allowed" });
        if (req.method === "OPTIONS") return void res.status(204).end();
        next();
    });

    app.use(["/config", "/api/storage"], (req, res, next) => {
        if (req.hostname === "127.0.0.1" || req.hostname === "localhost") return next();
        res.status(403).json({ ok: false, error: "host not allowed" });
    });

    // 基础探活与配置（严格受 Origin 白名单保护，仅本地允许来源或非浏览器客户端可读取）
    app.get("/health", (_req, res) => res.json(session.health()));
    app.get("/config", (_req, res) => {
        res.setHeader("Cache-Control", "no-store");
        const latest = readConfig();
        res.json({
            ok: true,
            protocolVersion: AGENT_PROTOCOL_VERSION,
            url: config.url,
            hasToken: true,
            token: config.token,
            mode: latest.mode || config.mode || "core",
            timeoutSeconds: latest.timeoutSeconds || config.timeoutSeconds || 60,
        });
    });

    // 鉴权中间件
    app.use((req, res, next) => {
        if (validToken(req, requestUrl(req, config), config.token)) return next();
        res.status(401).json({ ok: false, error: "invalid token" });
    });

    if (options?.storageRoot) app.use("/api/storage", createWorkspaceStorage(options.storageRoot));

    // 网关与智能体当前配置
    app.get("/api/config", (_req, res) => {
        const latest = readConfig();
        res.json({
            ok: true,
            url: config.url,
            token: config.token,
            mode: latest.mode || config.mode || "core",
            timeoutSeconds: latest.timeoutSeconds || config.timeoutSeconds || 60,
            workspacePath: latest.workspace?.workspacePath || "",
        });
    });

    // 更新网关智能体参数（模式与超时）
    app.post("/api/config", (req, res) => {
        const { mode, timeoutSeconds } = req.body || {};
        const latest = readConfig();
        let updated = false;

        if (mode === "core" || mode === "all") {
            latest.mode = mode;
            config.mode = mode;
            updated = true;
        }

        if (typeof timeoutSeconds === "number" && Number.isFinite(timeoutSeconds)) {
            const clamped = Math.max(60, Math.min(600, Math.round(timeoutSeconds / 30) * 30));
            latest.timeoutSeconds = clamped;
            config.timeoutSeconds = clamped;
            updated = true;
        }

        if (updated) {
            persistConfig(latest);
        }

        res.json({
            ok: true,
            mode: latest.mode || config.mode || "core",
            timeoutSeconds: latest.timeoutSeconds || config.timeoutSeconds || 60,
        });
    });

    // SSE 兜底长连接
    app.get("/events", (req, res) => {
        session.openEvents(requestUrl(req, config), res);
    });

    // 画布状态与激活
    app.post("/canvas/state", (req, res) => {
        session.updateState(req.body, String(req.query.clientId || "") || undefined);
        res.json({ ok: true });
    });

    app.post("/canvas/activate", (req, res) => {
        session.activateClient(String(req.query.clientId || ""));
        res.json({ ok: true });
    });

    app.post("/canvas/result", (req, res) => {
        const ok = session.resolveResult(String(req.query.clientId || ""), req.body);
        res.status(ok ? 200 : 409).json({ ok });
    });

    // MCP stdio 转发路由：工具调用
    app.post("/api/tools", route(async (req, res) => {
        try {
            const result = await session.callTool(req.body?.name, req.body?.input || {});
            res.json({ ok: true, result });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            res.status(400).json({ ok: false, error: message });
        }
    }));

    // MCP stdio 转发路由：内存只读资源 (Resources)
    app.get("/api/resources/state", route(async (_req, res) => {
        const result = session.getCanvasResource();
        res.json({ ok: true, result });
    }));

    app.get("/api/resources/selection", route(async (_req, res) => {
        const result = session.getSelectionResource();
        res.json({ ok: true, result });
    }));

    // 全局错误处理
    app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
        const message = error instanceof Error ? error.message : String(error);
        logger.error("HTTP error", { error: message });
        res.status(500).json({ ok: false, error: message });
    });

    return app;
}

/** 启动仅监听本机的 Canvas MCP HTTP 服务与 WebSocket 网关。 */
export function startHttpServer() {
    const config = loadConfig(true);
    const port = Number(process.env.PORT) || Number(new URL(config.url).port) || DEFAULT_PORT;
    config.url = `http://127.0.0.1:${port}`;
    saveConfig(config);

    ensureSiteWorkspace(config);
    const session = new CanvasSession({
        getToolTimeoutMs: () => (config.timeoutSeconds || 60) * 1000,
    });
    const storageRoot = process.env.CANVAS_ASSETS_DIR || fileURLToPath(new URL("../../../Assets", import.meta.url));
    const app = createHttpApp(config, session, { storageRoot });

    const httpServer = app.listen(port, "127.0.0.1", () => {
        checkVersions();
        console.log(`Canvas MCP Gateway: ${config.url} (WebSocket: ws://127.0.0.1:${port}/canvas-bridge)`);
        console.log(`Connect Token: ${config.token}`);
        console.log("--- External Agent MCP Command ---");
        console.log(`node dist/index.js mcp --core`);
    });

    // 全双工 WebSocket 网关 (/canvas-bridge)，严格校验 Origin 与 Token
    const wss = new WebSocketServer({ server: httpServer, path: "/canvas-bridge" });
    wss.on("connection", (ws, req) => {
        if (!isAllowedOrigin(req.headers.origin, config)) {
            ws.close(4403, "origin not allowed");
            return;
        }
        const url = new URL(req.url || "/", config.url);
        const token = url.searchParams.get("token") || String(req.headers["x-canvas-agent-token"] || "");
        if (!safeTokenEquals(token, config.token)) {
            ws.close(4401, "invalid token");
            return;
        }
        const clientId = url.searchParams.get("clientId") || crypto.randomUUID();
        session.registerWsClient(clientId, ws);
    });

    return { app, httpServer, wss, session, config };
}

function route(handler: (req: Request, res: Response) => Promise<unknown>) {
    return (req: Request, res: Response, next: NextFunction) => void handler(req, res).catch(next);
}

function requestUrl(req: Request, config: CanvasAgentConfig) {
    return new URL(req.originalUrl || req.url || "/", config.url);
}

function setCors(req: Request, res: Response, config: CanvasAgentConfig) {
    const origin = req.headers.origin;
    if (!origin) return true;
    if (!isAllowedOrigin(origin, config)) return false;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "content-type,x-canvas-agent-token,x-canvas-media-type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("Vary", "Origin");
    return true;
}

export function safeTokenEquals(candidate: string, expected: string): boolean {
    if (!candidate || !expected) return false;
    const a = Buffer.from(candidate);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

function validToken(req: Request, url: URL, token: string) {
    const queryToken = url.searchParams.get("token") || "";
    if (safeTokenEquals(queryToken, token)) return true;
    const header = req.headers["x-canvas-agent-token"];
    if (typeof header === "string") return safeTokenEquals(header, token);
    if (Array.isArray(header)) return header.some((item) => safeTokenEquals(item, token));
    return false;
}
