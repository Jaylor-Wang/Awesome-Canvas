/**
 * 路由分包预加载器 (Hover / Intent Preload)
 * 在用户鼠标悬停于链接、卡片或按钮上时，提前在后台静默拉取目标路由代码 chunk，
 * 兼具代码分割按需拆包优势与接近 0 延迟的秒开切换体验。
 */
export const preloadRoute = {
    canvasProject: () => import("@/pages/canvas/project"),
    canvas: () => import("@/pages/canvas"),
    image: () => import("@/pages/image"),
    video: () => import("@/pages/video"),
    assets: () => import("@/pages/assets"),
    mcp: () => import("@/pages/mcp"),
    config: () => import("@/pages/config"),
} as const;

export type PreloadRouteKey = keyof typeof preloadRoute;
