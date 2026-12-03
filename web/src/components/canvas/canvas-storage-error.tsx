import { useState } from "react";
import { Alert, Button } from "antd";
import { RotateCw, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { WorkspaceStorageError } from "@/services/workspace-storage";
import { flushPendingCanvasPersist, isCanvasConflictError, overwriteConflictProject, reloadConflictProject, retryCanvasHydration, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useConfigStore } from "@/stores/use-config-store";

type StorageLoadMessageKey = "canvas.storageLoadFailed" | "canvas.projectRestoreFailed" | "assets.storageLoadFailed" | "templates.storageLoadFailed";

export function CanvasStorageError({ messageKey = "canvas.storageLoadFailed", onRetry = retryCanvasHydration }: { messageKey?: StorageLoadMessageKey; onRetry?: () => void }) {
    const { t } = useTranslation();
    const showGatewayConfig = messageKey !== "canvas.projectRestoreFailed";
    return (
        <section className="flex h-full min-h-48 flex-col items-center justify-center gap-3 p-4 text-center text-foreground">
            <p role="alert">{t(messageKey)}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
                <Button icon={<RotateCw className="size-4" />} onClick={() => void onRetry()}>
                    {t("canvas.retryStorageLoad")}
                </Button>
                {showGatewayConfig ? (
                    <Button icon={<Settings2 className="size-4" />} onClick={() => useConfigStore.getState().openConfigDialog(false, "local-storage")}>
                        {t("canvas.configureGateway")}
                    </Button>
                ) : null}
            </div>
        </section>
    );
}

export function CanvasSaveError({ className, projectId }: { className?: string; projectId?: string }) {
    const { t } = useTranslation();
    const globalError = useCanvasStore((state) => state.persistError);
    const conflictProjectIds = useCanvasStore((state) => state.conflictProjectIds);
    const multiTabConflictProjectIds = useCanvasStore((state) => state.multiTabConflictProjectIds);
    const [retrying, setRetrying] = useState(false);

    const targetConflictId = projectId ? (conflictProjectIds.includes(projectId) ? projectId : undefined) : conflictProjectIds[0];
    const hasConflict = Boolean(targetConflictId);
    const hasMultiTabWarning = Boolean(projectId && multiTabConflictProjectIds.includes(projectId));
    const persistError = isCanvasConflictError(globalError) ? null : globalError;
    const isDeletedConflict = hasConflict && conflictProjectIds.length === 1 && globalError instanceof WorkspaceStorageError && globalError.code === "PROJECT_DELETED";

    if (!persistError && !hasConflict && !hasMultiTabWarning) return null;

    const runAction = async (action: () => Promise<unknown>) => {
        setRetrying(true);
        try {
            await action();
        } catch {
            // The store retains the pending changes and keeps the alert visible.
        } finally {
            setRetrying(false);
        }
    };

    if (hasConflict) {
        const activeConflictId = targetConflictId ?? projectId;
        return (
            <Alert
                className={className}
                type="error"
                showIcon
                title={t(isDeletedConflict ? "canvas.storageDeletedConflict" : "canvas.storageConflict")}
                action={
                    <div className="flex flex-wrap items-center gap-1.5">
                        {activeConflictId ? (
                            <Button size="small" loading={retrying} onClick={() => void runAction(() => reloadConflictProject(activeConflictId))}>
                                {t("canvas.reloadLatest")}
                            </Button>
                        ) : null}
                        {activeConflictId && !isDeletedConflict ? (
                            <Button size="small" danger loading={retrying} onClick={() => void runAction(() => overwriteConflictProject(activeConflictId))}>
                                {t("canvas.overwriteSave")}
                            </Button>
                        ) : null}
                    </div>
                }
            />
        );
    }

    if (!persistError && hasMultiTabWarning && projectId) {
        return <Alert className={className} type="warning" showIcon title={t("canvas.multiTabOpenWarning")} />;
    }

    return (
        <Alert
            className={className}
            type="error"
            showIcon
            title={t("canvas.storageSaveFailed")}
            action={
                <Button size="small" loading={retrying} icon={<RotateCw className="size-3.5" />} onClick={() => void runAction(() => flushPendingCanvasPersist())}>
                    {t("canvas.retryStorageSave")}
                </Button>
            }
        />
    );
}
