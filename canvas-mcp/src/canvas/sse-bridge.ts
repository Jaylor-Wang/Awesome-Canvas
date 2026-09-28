import crypto from "node:crypto";
import type { ServerResponse } from "node:http";
import { logger } from "../utils/logger.js";

export type SseEventHandler = (clientId: string, res: ServerResponse) => void;

/**
 * SSE Bridge - 管理 Server-Sent Events 客户端连接与事件推送。
 * 职责：SSE 连接建立、心跳保活、事件广播。
 */
export class SseBridge {
    private clients = new Map<string, ServerResponse>();
    private connectHandlers: SseEventHandler[] = [];
    private disconnectHandlers: SseEventHandler[] = [];

    /** 注册连接事件监听器 */
    onConnect(handler: SseEventHandler) {
        this.connectHandlers.push(handler);
    }

    /** 注册断开事件监听器 */
    onDisconnect(handler: SseEventHandler) {
        this.disconnectHandlers.push(handler);
    }

    /** 建立 SSE 连接 */
    connect(
        clientId: string,
        res: ServerResponse,
        initialEvents: Array<{ type: string; payload: unknown }> = [],
        options: { statusOnly?: boolean } = {}
    ) {
        const statusOnly = Boolean(options.statusOnly);
        logger.info("SSE client connected", { clientId, statusOnly });

        res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
        });

        if (!statusOnly) {
            this.clients.set(clientId, res);
        }

        // 发送初始事件
        initialEvents.forEach((event) => {
            this.sendEvent(res, event.type, event.payload);
        });

        // 启动心跳
        const heartbeat = setInterval(() => {
            this.sendEvent(res, "ping", { time: Date.now() });
        }, 15000);

        // 处理断开
        res.on("close", () => {
            clearInterval(heartbeat);
            logger.info("SSE client disconnected", { clientId, statusOnly });

            if (statusOnly || this.clients.get(clientId) !== res) return;
            this.clients.delete(clientId);
            this.disconnectHandlers.forEach((handler) => handler(clientId, res));
        });

        if (!statusOnly) {
            // 触发连接回调
            this.connectHandlers.forEach((handler) => handler(clientId, res));
        }
    }

    /** 向指定客户端发送事件 */
    send(clientId: string, type: string, payload: unknown): boolean {
        const res = this.clients.get(clientId);
        if (!res) return false;

        try {
            this.sendEvent(res, type, payload);
            return true;
        } catch (error) {
            logger.warn("Failed to send SSE event", { clientId, type, error });
            return false;
        }
    }

    /** 广播事件到所有连接的客户端 */
    broadcast(type: string, payload: unknown) {
        this.clients.forEach((res, clientId) => {
            try {
                this.sendEvent(res, type, payload);
            } catch (error) {
                logger.warn("Failed to broadcast SSE event", { clientId, type, error });
            }
        });
    }

    /** 发送 SSE 事件到响应流 */
    private sendEvent(res: ServerResponse, type: string, payload: unknown) {
        if (res.destroyed) return;
        res.write(`event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
    }

    /** 获取客户端连接状态 */
    has(clientId: string): boolean {
        return this.clients.has(clientId);
    }

    /** 获取所有连接的客户端 ID */
    getClientIds(): string[] {
        return Array.from(this.clients.keys());
    }

    /** 获取连接数 */
    get size(): number {
        return this.clients.size;
    }

    /** 关闭所有连接 */
    closeAll() {
        this.clients.forEach((res, clientId) => {
            try {
                res.end();
            } catch (error) {
                logger.warn("Failed to close SSE connection", { clientId, error });
            }
        });
        this.clients.clear();
    }
}
