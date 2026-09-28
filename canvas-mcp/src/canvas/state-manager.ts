import type { CanvasSnapshot } from "./types.js";

/**
 * Canvas State Manager - 管理多客户端画布状态缓存与同步。
 * 职责：状态存储、单调 revision 递增、内存快速读取。
 */
export class CanvasStateManager {
    private states = new Map<string, CanvasSnapshot>();
    private revisions = new Map<string, number>();
    private activeClientId = "";
    private boundClientId = "";

    /** 更新指定客户端的画布状态，单调递增 revision */
    update(clientId: string, snapshot: unknown) {
        if (!snapshot || typeof snapshot !== "object") return;

        const state = snapshot as CanvasSnapshot;
        const currentRev = (this.revisions.get(clientId) || 0) + 1;
        this.revisions.set(clientId, currentRev);
        (state as unknown as { revision: number }).revision = currentRev;

        this.states.set(clientId, state);

        if (!this.activeClientId) {
            this.activeClientId = clientId;
        }
    }

    /** 获取指定客户端的画布状态 */
    get(clientId: string): CanvasSnapshot | null {
        return this.states.get(clientId) || null;
    }

    /** 获取当前目标客户端的画布状态 */
    getCurrent(): CanvasSnapshot | null {
        const targetId = this.boundClientId || this.activeClientId;
        return targetId ? this.states.get(targetId) || null : null;
    }

    /** 获取当前客户端的状态 revision */
    getCurrentRevision(): number {
        const targetId = this.boundClientId || this.activeClientId;
        return targetId ? this.revisions.get(targetId) || 0 : 0;
    }

    /** 删除指定客户端的画布状态 */
    delete(clientId: string) {
        this.states.delete(clientId);
        this.revisions.delete(clientId);
        if (this.boundClientId === clientId) {
            this.boundClientId = "";
        }
        if (this.activeClientId === clientId) {
            const next = Array.from(this.states.keys())[0] || "";
            this.activeClientId = next;
        }
    }

    /** 设置活跃客户端 */
    setActive(clientId: string) {
        if (this.states.has(clientId)) {
            this.activeClientId = clientId;
        }
    }

    /** 获取活跃客户端 ID */
    getActiveClientId(): string {
        return this.activeClientId;
    }

    /** 绑定客户端（用于 turn 级别的工具调用） */
    bind(clientId: string) {
        this.boundClientId = clientId;
    }

    /** 解除客户端绑定 */
    unbind() {
        this.boundClientId = "";
    }

    /** 获取当前目标客户端 ID */
    getTargetClientId(): string {
        return this.boundClientId || this.activeClientId;
    }

    /** 获取所有客户端 ID */
    getClientIds(): string[] {
        return Array.from(this.states.keys());
    }

    /** 获取客户端数量 */
    get size(): number {
        return this.states.size;
    }

    /** 检查是否有画布状态 */
    hasAnyState(): boolean {
        return this.states.size > 0;
    }

    /** 清空所有状态 */
    clear() {
        this.states.clear();
        this.revisions.clear();
        this.activeClientId = "";
        this.boundClientId = "";
    }
}
