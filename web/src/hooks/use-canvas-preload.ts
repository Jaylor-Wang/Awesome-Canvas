import { useEffect } from "react";
import { preloadRoute } from "@/lib/route-preload";

/**
 * 全局画布分包 300ms 极简闲时预热 Hook
 * 首屏渲染完成 300ms（先于用户实际点击操作）后，通过 requestIdleCallback
 * 在浏览器主线程空闲时静默预加载画布 Chunk，兼顾极致秒开与纯粹精简的代码实现。
 */
export function useCanvasPreload() {
    useEffect(() => {
        // 1. 省流模式保护：开启 Save-Data 时不自动预拉取
        const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { saveData?: boolean } }) : undefined;
        if (nav?.connection?.saveData) return;

        let idleId: number | undefined;
        let timerId: number | undefined;
        let onVisibleHandler: (() => void) | undefined;

        const executePreload = () => {
            const execute = () => {
                preloadRoute.canvas();
                preloadRoute.canvasProject();
            };

            // 微观空闲帧执行，避免任何掉帧，超时 1.5s 兜底
            if ("requestIdleCallback" in window) {
                idleId = window.requestIdleCallback(execute, { timeout: 1500 });
            } else {
                execute();
            }
        };

        const schedule = () => {
            if (document.visibilityState === "hidden") {
                onVisibleHandler = () => {
                    if (document.visibilityState === "visible") {
                        if (onVisibleHandler) {
                            document.removeEventListener("visibilitychange", onVisibleHandler);
                            onVisibleHandler = undefined;
                        }
                        schedule();
                    }
                };
                document.addEventListener("visibilitychange", onVisibleHandler);
                return;
            }

            // 稳准的 300ms 调度
            timerId = window.setTimeout(executePreload, 300);
        };

        schedule();

        return () => {
            if (timerId) window.clearTimeout(timerId);
            if (onVisibleHandler) {
                document.removeEventListener("visibilitychange", onVisibleHandler);
            }
            if (idleId && "cancelIdleCallback" in window) {
                window.cancelIdleCallback(idleId);
            }
        };
    }, []);
}
