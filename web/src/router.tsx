import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, Outlet } from "react-router-dom";

import { AnalyticsTracker } from "@/components/layout/analytics-tracker";
import UserLayout from "@/layouts/user-layout";
import HomePage from "@/pages/home";

const AssetsPage = lazy(() => import("@/pages/assets"));
const CanvasPage = lazy(() => import("@/pages/canvas"));
const CanvasProjectPage = lazy(() => import("@/pages/canvas/project"));
const ConfigPage = lazy(() => import("@/pages/config"));

const McpDocsPage = lazy(() => import("@/pages/mcp"));

const NotFound = lazy(() => import("@/pages/not-found"));

export const router = createBrowserRouter([
    {
        element: (
            <UserLayout>
                <AnalyticsTracker />
                <Suspense fallback={null}>
                    <Outlet />
                </Suspense>
            </UserLayout>
        ),
        children: [
            { path: "/", element: <HomePage /> },
            { path: "/image", element: <Navigate to="/canvas" replace /> },
            { path: "/video", element: <Navigate to="/canvas" replace /> },
            { path: "/assets", element: <AssetsPage /> },
            { path: "/mcp", element: <McpDocsPage /> },
            { path: "/prompts", element: <Navigate to="/mcp" replace /> },
            { path: "/canvas", element: <CanvasPage /> },
            { path: "/canvas/:id", element: <CanvasProjectPage /> },
            { path: "/config", element: <ConfigPage /> },
        ],
    },
    {
        path: "*",
        element: (
            <Suspense fallback={null}>
                <NotFound />
            </Suspense>
        ),
    },
]);
