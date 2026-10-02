/**
 * 客户端连接基类：统一管理长连接客户端集合与生命周期事件。
 */
export abstract class BaseBridge<TConnection> {
    protected clients = new Map<string, TConnection>();
    protected disconnectHandlers: Array<(clientId: string) => void> = [];

    /** 注册断开连接监听器 */
    onDisconnect(handler: (clientId: string) => void) {
        this.disconnectHandlers.push(handler);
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

    /** 触发断开连接回调 */
    protected notifyDisconnect(clientId: string) {
        for (const handler of this.disconnectHandlers) {
            handler(clientId);
        }
    }
}
