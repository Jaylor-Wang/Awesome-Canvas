import crypto from "node:crypto";
import { ZodError } from "zod";
import { logger } from "../utils/logger.js";
import type { ToolName } from "./schemas.js";
import { isToolName, parseToolInput } from "./tools.js";

export type ToolCallRequest = {
    requestId: string;
    clientId: string;
    name: ToolName;
    input: Record<string, unknown>;
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
};

export type ToolResultHandler = (requestId: string, clientId: string, result: unknown) => void;
export type ToolErrorHandler = (requestId: string, clientId: string, error: string) => void;

/**
 * Tool Dispatcher - 管理工具调用的路由、验证与结果追踪。
 * 错误分类：
 * - [NO_CANVAS]: 浏览器未连接网关
 * - [TIMEOUT]: 120s 内前端未响应
 * - [INVALID_INPUT]: Zod 参数校验失败
 * - [APPLY_FAILED]: 前端执行失败
 */
export const DEFAULT_TOOL_TIMEOUT_MS = 120_000;

export class ToolDispatcher {
    private pending = new Map<string, ToolCallRequest>();
    private timers = new Map<string, ReturnType<typeof setTimeout>>();
    private resultHandlers: ToolResultHandler[] = [];
    private errorHandlers: ToolErrorHandler[] = [];

    constructor(private getTimeoutMs: () => number = () => DEFAULT_TOOL_TIMEOUT_MS) {}

    private clearTimer(requestId: string) {
        const timer = this.timers.get(requestId);
        if (timer) {
            clearTimeout(timer);
            this.timers.delete(requestId);
        }
    }

    /** 注册工具调用成功回调 */
    onResult(handler: ToolResultHandler) {
        this.resultHandlers.push(handler);
    }

    /** 注册工具调用失败回调 */
    onError(handler: ToolErrorHandler) {
        this.errorHandlers.push(handler);
    }

    /** 发起工具调用 */
    async call(
        name: unknown,
        rawInput: unknown,
        clientId: string,
        sendFn: (clientId: string, payload: unknown) => boolean,
    ): Promise<unknown> {
        if (!isToolName(name)) {
            throw new Error(`[INVALID_INPUT] 未知工具：${String(name)}`);
        }

        let input: Record<string, unknown>;
        try {
            input = parseToolInput(name, rawInput) as Record<string, unknown>;
        } catch (error) {
            if (error instanceof ZodError) {
                const fields = error.issues.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`).join(", ");
                throw new Error(`[INVALID_INPUT] 工具 ${name} 参数校验失败：${fields}`);
            }
            throw error;
        }

        const requestId = crypto.randomUUID();
        logger.info("Tool call dispatched", { name, requestId, clientId });

        return new Promise((resolve, reject) => {
            this.pending.set(requestId, {
                requestId,
                clientId,
                name,
                input,
                resolve,
                reject,
            });

            const payload = {
                action: "tool_call",
                requestId,
                name,
                input,
            };

            // 发送工具调用请求（失败允许瞬时重发 1 次）
            let sent = sendFn(clientId, payload);
            if (!sent) {
                // 仅重试 1 次
                sent = sendFn(clientId, payload);
            }

            if (!sent) {
                this.pending.delete(requestId);
                reject(new Error("[NO_CANVAS] 发送工具请求失败，浏览器目标页面可能已断开连接。请检查画布页面是否保持开启。"));
                return;
            }

            // 动态读取网关配置的超时时间，并在完成/断开时及时清理定时器
            const rawTimeoutMs = this.getTimeoutMs();
            const timeoutMs = Number.isFinite(rawTimeoutMs) && rawTimeoutMs > 0 ? rawTimeoutMs : DEFAULT_TOOL_TIMEOUT_MS;
            const timeoutSeconds = Math.round(timeoutMs / 1000);
            const timer = setTimeout(() => {
                this.timers.delete(requestId);
                if (this.pending.has(requestId)) {
                    this.pending.delete(requestId);
                    reject(new Error(`[TIMEOUT] 工具调用超时 (${timeoutSeconds}s)：${name}，浏览器未能及时响应。`));
                }
            }, timeoutMs);
            timer.unref?.();
            this.timers.set(requestId, timer);
        });
    }

    /** 接收工具调用结果 */
    resolveResult(clientId: string, body: { requestId?: string; error?: string; result?: unknown }): boolean {
        const requestId = body.requestId;
        if (!requestId) return false;

        const request = this.pending.get(requestId);
        if (!request || request.clientId !== clientId) return false;

        this.clearTimer(requestId);
        this.pending.delete(requestId);

        logger.debug("Tool result received", { 
            requestId, 
            clientId, 
            error: body.error, 
            hasResult: body.result !== undefined 
        });

        if (body.error) {
            const formattedError = body.error.startsWith("[") ? body.error : `[APPLY_FAILED] ${body.error}`;
            request.reject(new Error(formattedError));
            this.errorHandlers.forEach((handler) => {
                handler(requestId, clientId, formattedError);
            });
        } else {
            request.resolve(body.result);
            this.resultHandlers.forEach((handler) => {
                handler(requestId, clientId, body.result);
            });
        }

        return true;
    }

    /** 清理指定客户端的待处理请求 */
    clearClient(clientId: string) {
        const cleared: string[] = [];
        for (const [requestId, request] of this.pending.entries()) {
            if (request.clientId === clientId) {
                request.reject(new Error("[NO_CANVAS] 目标网页已断开连接"));
                cleared.push(requestId);
            }
        }
        for (const id of cleared) {
            this.clearTimer(id);
            this.pending.delete(id);
        }
        if (cleared.length > 0) {
            logger.info("Cleared pending requests for client", { clientId, count: cleared.length });
        }
    }

    /** 获取待处理请求数量 */
    get pendingCount(): number {
        return this.pending.size;
    }

    /** 获取指定客户端的待处理请求数 */
    getClientPendingCount(clientId: string): number {
        let count = 0;
        for (const request of this.pending.values()) {
            if (request.clientId === clientId) count++;
        }
        return count;
    }
}
