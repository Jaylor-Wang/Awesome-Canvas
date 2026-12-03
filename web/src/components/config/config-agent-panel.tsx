import { App, Button, Form, InputNumber, Radio, Slider } from "antd";
import { Bot, CheckCircle2, Clock, Copy, Eye, EyeOff, Layers, RefreshCw, Terminal, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useCopyText } from "@/hooks/use-copy-text";
import { discoverAgentConfig } from "@/services/api/canvas-mcp";
import { getDefaultGatewayEndpoint, getGatewayEndpoint, subscribeGatewayEndpointChange } from "@/services/gateway-endpoint";

const DEFAULT_MCP_ENDPOINT = getDefaultGatewayEndpoint();
const DSH_INSTALL_CMD = "dsh plugin --profile web add dsh-awesome-canvas";

export function ConfigAgentPanel() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const copyText = useCopyText();

    const [loading, setLoading] = useState(true);
    const [online, setOnline] = useState(false);
    const [endpoint, setEndpoint] = useState(DEFAULT_MCP_ENDPOINT);
    const [token, setToken] = useState("");
    const [showToken, setShowToken] = useState(false);

    const [mode, setMode] = useState<"core" | "all">("core");
    const [timeoutSeconds, setTimeoutSeconds] = useState<number>(60);
    const [saving, setSaving] = useState(false);

    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // 加载当前网关配置与状态
    const fetchGatewayConfig = useCallback(async () => {
        setLoading(true);
        try {
            const currentEndpoint = getGatewayEndpoint();
            setEndpoint(currentEndpoint);
            const res = await discoverAgentConfig(currentEndpoint);
            if (res && res.ok) {
                setOnline(true);
                setEndpoint(currentEndpoint.startsWith("/") ? currentEndpoint : res.url || currentEndpoint);
                if (res.token) {
                    setToken(res.token);
                    if (typeof localStorage !== "undefined") localStorage.setItem("canvas-agent-token", res.token);
                }
                if (res.mode === "core" || res.mode === "all") {
                    setMode(res.mode);
                }
                if (typeof res.timeoutSeconds === "number") {
                    setTimeoutSeconds(res.timeoutSeconds);
                }
            } else {
                setOnline(false);
            }
        } catch {
            setOnline(false);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void fetchGatewayConfig();
        return subscribeGatewayEndpointChange(() => {
            void fetchGatewayConfig();
        });
    }, [fetchGatewayConfig]);

    useEffect(() => {
        return () => {
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        };
    }, []);

    // 持久化更新到本地网关 (~/.awesome-canvas/canvas-agent.json)
    const syncConfigToGateway = useCallback(
        async (nextMode: "core" | "all", nextTimeout: number) => {
            if (!token) return;
            setSaving(true);
            try {
                const res = await fetch(`${endpoint}/api/config`, {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "x-canvas-agent-token": token,
                    },
                    body: JSON.stringify({
                        mode: nextMode,
                        timeoutSeconds: nextTimeout,
                    }),
                });
                const body = (await res.json().catch(() => ({}))) as { ok?: boolean };
                if (body.ok) {
                    message.success(t("config.agent.saveSuccess"));
                } else {
                    message.error(t("config.agent.saveFailed"));
                }
            } catch {
                message.error(t("config.agent.saveFailed"));
            } finally {
                setSaving(false);
            }
        },
        [endpoint, message, t, token],
    );

    const handleModeChange = (nextMode: "core" | "all") => {
        setMode(nextMode);
        void syncConfigToGateway(nextMode, timeoutSeconds);
    };

    const handleTimeoutChange = (nextTimeout: number | null) => {
        if (!nextTimeout) return;
        const clamped = Math.max(60, Math.min(600, Math.round(nextTimeout / 30) * 30));
        setTimeoutSeconds(clamped);

        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            void syncConfigToGateway(mode, clamped);
        }, 400);
    };

    return (
        <Form layout="vertical" requiredMark={false} className="space-y-4">
            {/* 1. 网关状态与凭据卡片 */}
            <section className="rounded-xl border border-stone-200 bg-stone-50/50 p-4 dark:border-stone-800 dark:bg-stone-900/40">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                        <div className="flex size-8 items-center justify-center rounded-lg bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                            <Bot className="size-4" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 dark:text-stone-100">
                                <span>{t("config.agent.gatewayStatus")}</span>
                                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${online ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-rose-500/10 text-rose-600 dark:text-rose-400"}`}>
                                    {online ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
                                    {online ? t("config.agent.online") : t("config.agent.offline")}
                                </span>
                            </div>
                            <div className="mt-0.5 text-xs text-stone-500">{online ? t("config.agent.onlineHint") : t("config.agent.offlineHint")}</div>
                        </div>
                    </div>
                    <Button size="small" icon={<RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />} onClick={() => void fetchGatewayConfig()}>
                        {t("common.refresh")}
                    </Button>
                </div>

                {online ? (
                    <div className="mt-3.5 grid gap-2.5 pt-3 border-t border-stone-200/80 dark:border-stone-800 text-xs sm:grid-cols-2">
                        <div className="rounded-lg bg-stone-100/80 px-3 py-2 dark:bg-stone-800/60">
                            <div className="text-[11px] text-stone-400 dark:text-stone-500">{t("config.agent.endpoint")}</div>
                            <div className="mt-1 flex items-center justify-between gap-2">
                                <code className="truncate font-mono text-stone-800 dark:text-stone-200">{endpoint}</code>
                                <Button size="small" type="text" className="!size-6 !p-0" icon={<Copy className="size-3.5 text-stone-500" />} onClick={() => copyText(endpoint)} />
                            </div>
                        </div>
                        <div className="rounded-lg bg-stone-100/80 px-3 py-2 dark:bg-stone-800/60">
                            <div className="text-[11px] text-stone-400 dark:text-stone-500">{t("config.agent.token")}</div>
                            <div className="mt-1 flex items-center justify-between gap-2">
                                <code className="truncate font-mono text-stone-800 dark:text-stone-200">{showToken ? token : token ? "••••••••••••••••" : "--"}</code>
                                <div className="flex items-center gap-0.5">
                                    <Button size="small" type="text" className="!size-6 !p-0" icon={showToken ? <EyeOff className="size-3.5 text-stone-500" /> : <Eye className="size-3.5 text-stone-500" />} onClick={() => setShowToken((prev) => !prev)} />
                                    <Button size="small" type="text" className="!size-6 !p-0" icon={<Copy className="size-3.5 text-stone-500" />} onClick={() => copyText(token)} />
                                </div>
                            </div>
                        </div>
                    </div>
                ) : null}
            </section>

            {/* 2. 工具集暴露模式选择 */}
            <section className="rounded-xl border border-stone-200 p-4 dark:border-stone-800">
                <div className="mb-2 flex items-center gap-2">
                    <Layers className="size-4 text-stone-600 dark:text-stone-400" />
                    <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t("config.agent.modeTitle")}</span>
                </div>
                <div className="mb-3 text-xs text-stone-500">{t("config.agent.modeDescription")}</div>

                <Radio.Group value={mode} disabled={saving} onChange={(e) => handleModeChange(e.target.value)} className="w-full grid gap-2.5 sm:grid-cols-2">
                    <Radio value="core" className="!m-0 !flex !h-auto !items-start !rounded-lg !border !border-stone-200 !p-3 hover:!border-stone-400 dark:!border-stone-800 dark:hover:!border-stone-700">
                        <div className="ml-1">
                            <div className="font-medium text-stone-900 dark:text-stone-100">{t("config.agent.modeCore")}</div>
                            <div className="mt-1 text-xs text-stone-500 leading-relaxed">{t("config.agent.modeCoreDesc")}</div>
                        </div>
                    </Radio>
                    <Radio value="all" className="!m-0 !flex !h-auto !items-start !rounded-lg !border !border-stone-200 !p-3 hover:!border-stone-400 dark:!border-stone-800 dark:hover:!border-stone-700">
                        <div className="ml-1">
                            <div className="font-medium text-stone-900 dark:text-stone-100">{t("config.agent.modeAll")}</div>
                            <div className="mt-1 text-xs text-stone-500 leading-relaxed">{t("config.agent.modeAllDesc")}</div>
                        </div>
                    </Radio>
                </Radio.Group>
            </section>

            {/* 3. 超时时间调节 */}
            <section className="rounded-xl border border-stone-200 p-4 dark:border-stone-800">
                <div className="mb-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <Clock className="size-4 text-stone-600 dark:text-stone-400" />
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t("config.agent.timeoutTitle")}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                        <Button size="small" loading={saving && timeoutSeconds === 60} disabled={saving} type={timeoutSeconds === 60 ? "primary" : "default"} onClick={() => handleTimeoutChange(60)}>
                            {t("config.agent.presetRegular")}
                        </Button>
                        <Button size="small" loading={saving && timeoutSeconds === 180} disabled={saving} type={timeoutSeconds === 180 ? "primary" : "default"} onClick={() => handleTimeoutChange(180)}>
                            {t("config.agent.presetImage")}
                        </Button>
                        <Button size="small" loading={saving && timeoutSeconds === 600} disabled={saving} type={timeoutSeconds === 600 ? "primary" : "default"} onClick={() => handleTimeoutChange(600)}>
                            {t("config.agent.presetVideo")}
                        </Button>
                    </div>
                </div>
                <div className="mb-3 text-xs text-stone-500">{t("config.agent.timeoutDescription")}</div>

                <div className="flex items-center gap-4">
                    <div className="flex-1">
                        <Slider min={60} max={600} step={30} value={timeoutSeconds} onChange={(val) => handleTimeoutChange(val)} tooltip={{ formatter: (val) => `${val} 秒 (${(Number(val) / 60).toFixed(1)} 分钟)` }} />
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                        <InputNumber min={60} max={600} step={30} value={timeoutSeconds} onChange={(val) => handleTimeoutChange(val)} className="!w-24" />
                        <span className="text-xs text-stone-500">秒</span>
                    </div>
                </div>

                <div className="mt-2 text-[11px] text-stone-400 dark:text-stone-500 leading-relaxed">{t("config.agent.timeoutHint")}</div>
            </section>

            {/* 4. DSH 原生直连指引卡片 */}
            <section className="rounded-xl border border-stone-200 bg-stone-50/40 p-4 dark:border-stone-800 dark:bg-stone-900/30">
                <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 dark:text-stone-100">
                    <Terminal className="size-4" />
                    <span>{t("config.agent.dshTitle")}</span>
                </div>
                <div className="mt-1 text-xs text-stone-500">{t("config.agent.dshDesc")}</div>
                <div className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-stone-100 px-3 py-2 dark:bg-stone-900">
                    <code className="min-w-0 truncate text-xs font-mono text-stone-800 dark:text-stone-200">{DSH_INSTALL_CMD}</code>
                    <Button size="small" type="text" className="!size-6 !p-0" icon={<Copy className="size-3.5 text-stone-500" />} onClick={() => copyText(DSH_INSTALL_CMD)} />
                </div>
            </section>
        </Form>
    );
}
