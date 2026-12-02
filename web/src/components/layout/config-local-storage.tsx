import { Alert, Button, Spin } from "antd";
import { HardDrive, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { workspaceJson } from "@/services/workspace-storage";

export function ConfigLocalStorage({ active }: { active: boolean }) {
    const { t } = useTranslation();
    const [root, setRoot] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const refresh = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const result = await workspaceJson<{ root: string }>("/");
            setRoot(result.root);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : t("config.localStorage.readFailed"));
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        if (active) void refresh();
    }, [active, refresh]);

    return (
        <section className="space-y-3 rounded-lg border border-stone-200 p-4 dark:border-stone-800">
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
            {error ? <Alert type="error" showIcon message={t("config.localStorage.readFailed")} description={error} /> : loading && !root ? <Spin /> : <code className="break-all">{root}</code>}
        </section>
    );
}
