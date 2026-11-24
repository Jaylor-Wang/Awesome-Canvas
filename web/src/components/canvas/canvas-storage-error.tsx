import { Button } from "antd";
import { RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { retryCanvasHydration } from "@/stores/canvas/use-canvas-store";

export function CanvasStorageError({ messageKey = "canvas.storageLoadFailed", onRetry = retryCanvasHydration }: { messageKey?: "canvas.storageLoadFailed" | "canvas.projectRestoreFailed"; onRetry?: () => void }) {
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
