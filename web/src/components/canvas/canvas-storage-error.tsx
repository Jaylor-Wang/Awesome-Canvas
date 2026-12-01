import { useState } from "react";
import { Alert, Button } from "antd";
import { RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { flushPendingCanvasPersist, retryCanvasHydration, useCanvasStore } from "@/stores/canvas/use-canvas-store";

export function CanvasStorageError({ messageKey = "canvas.storageLoadFailed", onRetry = retryCanvasHydration }: { messageKey?: "canvas.storageLoadFailed" | "canvas.projectRestoreFailed" | "assets.storageLoadFailed"; onRetry?: () => void }) {
    const { t } = useTranslation();
    return (
        <section className="flex h-full min-h-48 flex-col items-center justify-center gap-3 p-4 text-center text-foreground">
            <p role="alert">{t(messageKey)}</p>
            <Button icon={<RotateCw className="size-4" />} onClick={() => void onRetry()}>
                {t("canvas.retryStorageLoad")}
            </Button>
        </section>
    );
}

export function CanvasSaveError({ className }: { className?: string }) {
    const { t } = useTranslation();
    const persistError = useCanvasStore((state) => state.persistError);
    const [retrying, setRetrying] = useState(false);
    if (!persistError) return null;

    const retry = async () => {
        setRetrying(true);
        try {
            await flushPendingCanvasPersist();
        } catch {
            // The store retains the pending changes and keeps the alert visible.
        } finally {
            setRetrying(false);
        }
    };
    return (
        <Alert
            className={className}
            type="error"
            showIcon
            title={t("canvas.storageSaveFailed")}
            action={
                <Button size="small" loading={retrying} icon={<RotateCw className="size-3.5" />} onClick={() => void retry()}>
                    {t("canvas.retryStorageSave")}
                </Button>
            }
        />
    );
}
