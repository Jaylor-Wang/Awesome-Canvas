import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer } from "ws";

import { AGENT_PROTOCOL_VERSION, CanvasSession } from "../canvas/session.js";
import { DEFAULT_PORT, ensureSiteWorkspace, loadConfig, saveConfig, type CanvasAgentConfig } from "../config.js";
import { logger } from "../utils/logger.js";
import { checkVersions } from "../version-check.js";

/** 启动仅监听本机的 Canvas MCP HTTP 服务与 WebSocket 网关。 */
export function startHttpServer() {
    const config = loadConfig(true);
    const port = Number(process.env.PORT) || Number(new URL(config.url).port) || DEFAULT_PORT;
    config.url = `http://127.0.0.1:${port}`;
    saveConfig(config);

    ensureSiteWorkspace(config);
    const session = new CanvasSession();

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
        const url = requestUrl(req, config);
        if (!setCors(req, res, url, config)) return void res.status(403).json({ ok: false, error: "origin not allowed" });
        if (req.method === "OPTIONS") return void res.json({});
        next();
    });

    // 基础探活与配置
    app.get("/health", (_req, res) => res.json(session.health()));
    app.get("/config", (_req, res) => {
        const latest = loadConfig(false);
        res.json({
            ok: true,
            protocolVersion: AGENT_PROTOCOL_VERSION,
            url: config.url,
            hasToken: true,
            token: config.token,
            mode: latest.mode || "core",
            timeoutSeconds: latest.timeoutSeconds || 60,
        });
    });

    // 鉴权中间件
    app.use((req, res, next) => {
        if (validToken(req, requestUrl(req, config), config.token)) return next();
        res.status(401).json({ ok: false, error: "invalid token" });
    });

    // 网关与智能体当前配置
    app.get("/api/config", (_req, res) => {
        const latest = loadConfig(false);
        res.json({
            ok: true,
            url: config.url,
            token: config.token,
            mode: latest.mode || "core",
            timeoutSeconds: latest.timeoutSeconds || 60,
            workspacePath: latest.workspace?.workspacePath || "",
        });
    });

    // 更新网关智能体参数（模式与超时）
    app.post("/api/config", (req, res) => {
        const { mode, timeoutSeconds } = req.body || {};
        const latest = loadConfig(false);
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
            saveConfig(latest);
        }

        res.json({
            ok: true,
            mode: latest.mode || "core",
            timeoutSeconds: latest.timeoutSeconds || 60,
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

    const httpServer = app.listen(port, "127.0.0.1", () => {
        checkVersions();
        console.log(`Canvas MCP Gateway: ${config.url} (WebSocket: ws://127.0.0.1:${port}/canvas-bridge)`);
        console.log(`Connect Token: ${config.token}`);
        console.log("--- External Agent MCP Command ---");
        console.log(`node dist/index.js mcp --core`);
    });

    // 全双工 WebSocket 网关 (/canvas-bridge)
    const wss = new WebSocketServer({ server: httpServer, path: "/canvas-bridge" });
    wss.on("connection", (ws, req) => {
        const url = new URL(req.url || "/", config.url);
        const token = url.searchParams.get("token") || String(req.headers["x-canvas-agent-token"] || "");
        if (token !== config.token) {
            ws.close(4401, "invalid token");
            return;
        }
        const clientId = url.searchParams.get("clientId") || crypto.randomUUID();
        session.registerWsClient(clientId, ws);
    });
}

function route(handler: (req: Request, res: Response) => Promise<unknown>) {
    return (req: Request, res: Response, next: NextFunction) => void handler(req, res).catch(next);
}

function requestUrl(req: Request, config: CanvasAgentConfig) {
    return new URL(req.originalUrl || req.url || "/", config.url);
}

function setCors(req: Request, res: Response, url: URL, config: CanvasAgentConfig) {
    const origin = req.headers.origin;
    res.setHeader("Access-Control-Allow-Origin", origin || "*");
    res.setHeader("Access-Control-Allow-Headers", "content-type,x-canvas-agent-token");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    if (!origin || req.method === "OPTIONS" || url.pathname === "/health" || url.pathname === "/config") return true;
    config.origins ||= [];
    if (validToken(req, url, config.token) && !config.origins.includes(origin)) {
        config.origins.push(origin);
        saveConfig(config);
    }
    res.setHeader("Vary", "Origin");
    return config.origins.includes(origin);
}

function validToken(req: Request, url: URL, token: string) {
    const header = req.headers["x-canvas-agent-token"];
    return url.searchParams.get("token") === token || header === token || (Array.isArray(header) && header.includes(token));
}
