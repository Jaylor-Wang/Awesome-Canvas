import { Alert, Button, Form, Input, Spin } from "antd";
import { HardDrive, RefreshCw, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { getDefaultGatewayEndpoint, getGatewayEndpoint, normalizeGatewayEndpoint, setGatewayEndpoint } from "@/services/gateway-endpoint";
import { workspaceJson } from "@/services/workspace-storage";
import { flushPendingCanvasPersist, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { flushAssetCatalog } from "@/stores/use-asset-store";
import { flushPromptTemplates } from "@/stores/use-prompt-template-store";

export function ConfigLocalStorage({ active }: { active: boolean }) {
    const { t } = useTranslation();
    const [endpointInput, setEndpointInput] = useState(getGatewayEndpoint);
    const [root, setRoot] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [switching, setSwitching] = useState(false);
    const switchPending = useRef(false);

    const refresh = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const result = await workspaceJson<{ root: string }>("/");
            setRoot(result.root);
        } catch (reason) {
            setRoot("");
            setError(reason instanceof Error ? reason.message : t("config.localStorage.readFailed"));
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        if (active) {
            setEndpointInput(getGatewayEndpoint());
            void refresh();
        }
    }, [active, refresh]);

    const applyGatewayEndpoint = async (raw: string) => {
        if (switchPending.current) return;
        const normalized = normalizeGatewayEndpoint(raw);
        if (raw.trim() && !normalized) {
            setError(t("config.localStorage.invalidGatewayUrl"));
            return;
        }
        const target = normalized || getDefaultGatewayEndpoint();
        if (target === getGatewayEndpoint()) {
            setEndpointInput(target);
            void refresh();
            return;
        }
        switchPending.current = true;
        setSwitching(true);
        setError("");
        try {
            await Promise.all([flushPendingCanvasPersist(), flushAssetCatalog(), flushPromptTemplates()]);
            await flushPendingCanvasPersist();
            if (useCanvasStore.getState().conflictProjectIds.length) throw new Error("Unresolved canvas conflicts");
        } catch {
            setError(t("config.localStorage.switchBlocked"));
            switchPending.current = false;
            setSwitching(false);
            return;
        }
        // Reload to discard revisions, credentials and media caches belonging to the previous workspace.
        setGatewayEndpoint(normalized, { notify: false });
        window.location.reload();
    };

    const defaultEndpoint = getDefaultGatewayEndpoint();

    return (
        <section className="space-y-4 rounded-lg border border-stone-200 p-4 dark:border-stone-800">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <div className="flex items-center gap-2 text-sm font-semibold">
                        <HardDrive className="size-4" />
                        {t("config.localStorage.title")}
                    </div>
                    <div className="mt-1 text-xs text-stone-500">{t("config.localStorage.description")}</div>
                </div>
                <Button icon={<RefreshCw className="size-4" />} loading={loading} onClick={() => void refresh()}>
                    {t("config.localStorage.refresh")}
                </Button>
            </div>
            <Form layout="vertical" requiredMark={false} disabled={switching} onFinish={() => void applyGatewayEndpoint(endpointInput)}>
                <Form.Item label={t("config.localStorage.gatewayUrl")} extra={t("config.localStorage.gatewayUrlDescription")} className="mb-0">
                    <div className="flex flex-wrap gap-2">
                        <Input className="min-w-60 flex-1" value={endpointInput} placeholder={defaultEndpoint} onChange={(event) => setEndpointInput(event.target.value)} />
                        <Button type="primary" htmlType="submit" loading={switching}>
                            {t("common.save")}
                        </Button>
                        <Button icon={<RotateCcw className="size-4" />} onClick={() => void applyGatewayEndpoint("")}>
                            {t("config.localStorage.resetGatewayUrl")}
                        </Button>
                    </div>
                </Form.Item>
            </Form>
            {error ? <Alert type="error" showIcon title={t("config.localStorage.readFailed")} description={error} /> : loading && !root ? <Spin /> : <code className="block break-all">{root}</code>}
        </section>
    );
}
