import { useEffect, useRef } from "react";

export type PerformanceMetrics = {
  fps: number;
  renderTime: number;
  visibleNodes: number;
  totalNodes: number;
};

/**
 * Monitors canvas rendering performance.
 * Tracks FPS, render time, and node counts for performance optimization.
 */
export function useCanvasPerformanceMonitor(enabled = false) {
  const metricsRef = useRef<PerformanceMetrics>({
    fps: 60,
    renderTime: 0,
    visibleNodes: 0,
    totalNodes: 0,
  });
  const frameTimesRef = useRef<number[]>([]);
  const lastFrameRef = useRef<number>(performance.now());

  useEffect(() => {
    if (!enabled) return;

    let rafId: number;

    const measureFrame = () => {
      const now = performance.now();
      const delta = now - lastFrameRef.current;
      
      frameTimesRef.current.push(delta);
      if (frameTimesRef.current.length > 60) {
        frameTimesRef.current.shift();
      }

      const avgFrameTime = frameTimesRef.current.reduce((a, b) => a + b, 0) / frameTimesRef.current.length;
      metricsRef.current.fps = Math.round(1000 / avgFrameTime);
      metricsRef.current.renderTime = avgFrameTime;

      lastFrameRef.current = now;
      rafId = requestAnimationFrame(measureFrame);
    };

    rafId = requestAnimationFrame(measureFrame);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [enabled]);

  const updateNodeCounts = (visible: number, total: number) => {
    metricsRef.current.visibleNodes = visible;
    metricsRef.current.totalNodes = total;
  };

  const getMetrics = (): PerformanceMetrics => metricsRef.current;

  const logMetrics = () => {
    const metrics = metricsRef.current;
    console.log("[Canvas Performance]", {
      fps: metrics.fps,
      renderTime: `${metrics.renderTime.toFixed(2)}ms`,
      nodes: `${metrics.visibleNodes}/${metrics.totalNodes}`,
      cullingRatio: `${((1 - metrics.visibleNodes / metrics.totalNodes) * 100).toFixed(1)}%`,
    });
  };

  return {
    updateNodeCounts,
    getMetrics,
    logMetrics,
  };
}
