import type { WebSocket } from "ws";
import { logger } from "../utils/logger.js";

export type WsMessageHandler = (clientId: string, data: Record<string, unknown>) => void;

/**
 * WebSocket Bridge - 管理 WebSocket 客户端连接与消息路由。
 * 职责：客户端注册、连接保活、消息解析与分发。
 */
export class WebSocketBridge {
    private clients = new Map<string, WebSocket>();
    private messageHandlers = new Map<string, WsMessageHandler>();
    private disconnectHandlers: Array<(clientId: string) => void> = [];

    /** 注册断开连接监听器 */
    onDisconnect(handler: (clientId: string) => void) {
        this.disconnectHandlers.push(handler);
    }
    /** 注册消息处理器 */
    onMessage(action: string, handler: WsMessageHandler) {
        this.messageHandlers.set(action, handler);
    }

    /** 注册 WebSocket 客户端 */
    register(clientId: string, ws: WebSocket, protocolVersion: number) {
        this.clients.set(clientId, ws);
        logger.info("WebSocket client registered", { clientId });

        ws.send(JSON.stringify({ 
            action: "connected", 
            clientId, 
            version: protocolVersion 
        }));

        if (typeof ws.on === "function") {
            ws.on("message", (rawData) => this.handleMessage(clientId, Buffer.from(rawData.toString())));
            ws.on("close", () => this.unregister(clientId));
            ws.on("error", (error) => {
                logger.warn("WebSocket error", { clientId, error });
            });
        }
    }
    /** 注销 WebSocket 客户端 */
    unregister(clientId: string) {
        if (!this.clients.has(clientId)) return;
        this.clients.delete(clientId);
        logger.info("WebSocket client unregistered", { clientId });
        for (const handler of this.disconnectHandlers) {
            handler(clientId);
        }
    }

    /** 处理来自客户端的消息 */
    handleMessage(clientId: string, rawData: string | Buffer) {
        try {
            const data = JSON.parse(rawData.toString()) as Record<string, unknown>;
            const action = String(data.action || "");

            // 内置 ping/pong 处理
            if (action === "ping") {
                this.send(clientId, { action: "pong", time: Date.now() });
                return;
            }

            // 分发到注册的处理器
            const handler = this.messageHandlers.get(action);
            if (handler) {
                handler(clientId, data);
            } else {
                logger.warn("Unknown WebSocket action", { clientId, action });
            }
        } catch (error) {
            logger.warn("Invalid WebSocket message", { clientId, error });
        }
    }

    /** 向指定客户端发送消息 */
    send(clientId: string, payload: unknown): boolean {
        const ws = this.clients.get(clientId);
        if (!ws || ws.readyState !== 1) return false;

        try {
            ws.send(JSON.stringify(payload));
            return true;
        } catch (error) {
            logger.warn("Failed to send WebSocket message", { clientId, error });
            return false;
        }
    }

    /** 广播消息到所有连接的客户端 */
    broadcast(payload: unknown) {
        const message = JSON.stringify(payload);
        this.clients.forEach((ws, clientId) => {
            if (ws.readyState === 1) {
                try {
                    ws.send(message);
                } catch (error) {
                    logger.warn("Failed to broadcast to client", { clientId, error });
                }
            }
        });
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
}
