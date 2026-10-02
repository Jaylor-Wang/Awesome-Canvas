import { useCallback, useEffect, useRef } from "react";
import type { CanvasNodeData, ContextMenuState, Position, ViewportTransform } from "@/types/canvas";

export interface CanvasCoreParams {
    nodesRef: React.RefObject<CanvasNodeData[]>;
    viewportRef: React.RefObject<ViewportTransform>;
    viewport: ViewportTransform;
    setViewport: React.Dispatch<React.SetStateAction<ViewportTransform>>;
    size: { width: number; height: number };
    setSize: React.Dispatch<React.SetStateAction<{ width: number; height: number }>>;
    containerRef: React.RefObject<HTMLDivElement | null>;
    setSelectedNodeIds: (ids: Set<string>) => void;
    setSelectedConnectionId: (id: string | null) => void;
    setContextMenu: (menu: ContextMenuState | null) => void;
}

/**
 * CanvasCore - 纯视口与变换逻辑 Hook
 * 职责：视口缩放、平移矩阵、屏幕与画布坐标互转、节点聚焦定位与容器自适应。
 */
export function useCanvasCore({ nodesRef, viewportRef, setViewport, size, setSize, containerRef, setSelectedNodeIds, setSelectedConnectionId, setContextMenu }: CanvasCoreParams) {
    const didInitialCenterRef = useRef(false);
    const focusAnimRef = useRef<number | null>(null);

    // 监听视口容器尺寸变化并初始化居中
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            setSize({ width: rect.width, height: rect.height });
            if (!didInitialCenterRef.current) {
                didInitialCenterRef.current = true;
                setViewport({ x: rect.width / 2, y: rect.height / 2, k: 1 });
            }
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, [containerRef, setSize, setViewport]);

    // 屏幕像素坐标转画布世界坐标
    const screenToCanvas = useCallback(
        (clientX: number, clientY: number): Position => {
            const rect = containerRef.current?.getBoundingClientRect();
            const currentViewport = viewportRef.current;
            const localX = clientX - (rect?.left || 0);
            const localY = clientY - (rect?.top || 0);

            return {
                x: (localX - currentViewport.x) / currentViewport.k,
                y: (localY - currentViewport.y) / currentViewport.k,
            };
        },
        [containerRef, viewportRef],
    );

    // 获取当前视口中心对应的画布世界坐标
    const getCanvasCenter = useCallback((): Position => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2, (rect?.top || 0) + (rect?.height || size.height) / 2);
    }, [containerRef, screenToCanvas, size.height, size.width]);

    // 重置视口到中心 (100% 缩放)
    const resetViewport = useCallback(() => {
        setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
        setContextMenu(null);
    }, [setContextMenu, setViewport, size.height, size.width]);

    // 平滑聚焦并缩放到指定节点
    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1);
            const target = { x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k };
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setContextMenu(null);

            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
            let startTime: number | null = null;
            const step = (now: number) => {
                if (startTime === null) startTime = now;
                const progress = Math.min((now - startTime) / duration, 1);
                const t = easeOutCubic(progress);
                setViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t });
                focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimRef.current = requestAnimationFrame(step);
        },
        [nodesRef, setContextMenu, setSelectedConnectionId, setSelectedNodeIds, setViewport, size.height, size.width, viewportRef],
    );

    // 清理聚焦动画帧
    useEffect(() => () => void (focusAnimRef.current && cancelAnimationFrame(focusAnimRef.current)), []);

    // 缩放到指定比例 (居中锚点缩放)
    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, 0.05), 5);
            setViewport((prev) => ({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            }));
            setContextMenu(null);
        },
        [setContextMenu, setViewport, size.height, size.width],
    );

    return {
        screenToCanvas,
        getCanvasCenter,
        resetViewport,
        focusNode,
        setZoomScale,
    };
}
