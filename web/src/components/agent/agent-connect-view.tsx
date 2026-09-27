import { App, Button, Input, Tooltip } from "antd";
import copyToClipboard from "copy-to-clipboard";
import { CheckCircle2, Copy, Cpu, Database, KeyRound, Link2, PlugZap, Terminal, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CanvasTheme } from "@/lib/canvas-theme";

export function AgentConnectView({
    theme,
    url,
    token,
    enabled,
    connected,
    activity,
    connectError,
    onUrlChange,
    onTokenChange,
    onToggleEnabled,
}: {
    theme: CanvasTheme;
    url: string;
    token: string;
    enabled: boolean;
    connected: boolean;
    activity: string;
    connectError: string;
    onUrlChange: (value: string) => void;
    onTokenChange: (value: string) => void;
    onToggleEnabled: () => void;
}) {
    const { t } = useTranslation();
    const { message } = App.useApp();

    const statusText = connectError ? t("agent.status.failed") : connected ? activity || "已建立网关长连接" : enabled ? t("agent.status.connecting") : t("agent.status.disconnected");
    const statusColor = connectError ? "#dc2626" : connected ? "#16a34a" : enabled ? "#d97706" : theme.node.muted;

    const copyText = (content: string, label = "配置已复制") => {
        copyToClipboard(content);
        message.success(label);
    };

    const clientPresets = [
        {
            title: "Cursor / Windsurf / Cline",
            desc: "在 mcpServers 配置中添加，采用 --core 精简工具集保障高效执行：",
            code: JSON.stringify(
                {
                    mcpServers: {
                        "awesome-canvas": {
                            command: "node",
                            args: ["./canvas-mcp/dist/index.js", "mcp", "--core"],
                        },
                    },
                },
                null,
                2,
            ),
        },
        {
            title: "Claude Code CLI",
            desc: "在终端中直接运行该命令，一键添加画布 MCP：",
            code: "claude mcp add --scope user --transport stdio awesome-canvas -- node ./canvas-mcp/dist/index.js mcp --core",
        },
        {
            title: "Claude Desktop",
            desc: "添加到 claude_desktop_config.json 的 mcpServers 节点：",
            code: JSON.stringify(
                {
                    "awesome-canvas": {
                        command: "node",
                        args: ["E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js", "mcp", "--core"],
                    },
                },
                null,
                2,
            ),
        },
    ];

    return (
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
            {/* 1. 本地网关服务启动 */}
            <div className="rounded-xl border p-3.5 space-y-3" style={{ borderColor: theme.node.stroke }}>
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Terminal className="size-4 text-sky-500" />
                        <span className="text-sm font-semibold leading-5">1. 启动本地 MCP 网关</span>
                    </div>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400">独立后台进程</span>
                </div>
                <div className="text-xs leading-5" style={{ color: theme.node.muted }}>
                    在项目根目录下打开终端，运行命令启动内置 MCP 服务端与 WebSocket 全双工网关：
                </div>
                <div className="flex items-center gap-2 rounded-lg border bg-stone-500/5 px-2.5 py-1.5" style={{ borderColor: theme.node.stroke }}>
                    <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap text-xs font-mono">cd canvas-mcp && npm start</code>
                    <Tooltip title="复制命令">
                        <Button size="small" type="text" className="!h-6 !w-6 !min-w-6" icon={<Copy className="size-3.5" />} onClick={() => copyText("cd canvas-mcp && npm start", "启动命令已复制")} />
                    </Tooltip>
                </div>
            </div>

            {/* 2. 网页全双工长连接 */}
            <div className="rounded-xl border p-3.5 space-y-3" style={{ borderColor: theme.node.stroke }}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                            <PlugZap className="size-4 text-amber-500" />
                            <span className="text-sm font-semibold leading-5">2. 画布网页长连接</span>
                            <span
                                className="inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] leading-4"
                                style={{ borderColor: statusColor, color: statusColor }}
                            >
                                <span className="size-1.5 shrink-0 rounded-full" style={{ background: statusColor }} />
                                <span className="truncate">{statusText}</span>
                            </span>
                        </div>
                        <div className="mt-1 text-xs leading-5" style={{ color: theme.node.muted }}>
                            通过全双工 WebSocket 长连接（/canvas-bridge）向外部 Agent 直供状态与毫秒级派发操作。
                        </div>
                    </div>
                    <Button className="!h-8 !px-3" type={enabled ? "default" : "primary"} icon={<PlugZap className="size-4" />} onClick={onToggleEnabled}>
                        {enabled ? "断开网关" : "连接网关"}
                    </Button>
                </div>
                <div className="grid gap-2.5 pt-1">
                    <div className="grid gap-1">
                        <span className="flex items-center gap-1 text-[11px] font-medium" style={{ color: theme.node.muted }}>
                            <Link2 className="size-3" />
                            <span>网关地址 (Local URL)</span>
                        </span>
                        <Input size="middle" prefix={<Link2 className="mr-1 size-3.5 opacity-50" />} value={url} onChange={(e) => onUrlChange(e.target.value)} placeholder="http://127.0.0.1:17371" />
                    </div>
                    <div className="grid gap-1">
                        <span className="flex items-center gap-1 text-[11px] font-medium" style={{ color: theme.node.muted }}>
                            <KeyRound className="size-3" />
                            <span>连接 Token (Connect Token)</span>
                        </span>
                        <Input.Password
                            size="middle"
                            prefix={<KeyRound className="mr-1 size-3.5 opacity-50" />}
                            value={token}
                            onChange={(e) => onTokenChange(e.target.value)}
                            placeholder="自动发现或手动输入 Token"
                        />
                    </div>
                    {connectError ? (
                        <div className="rounded-md border border-red-500/20 bg-red-500/5 px-2.5 py-1.5 text-xs leading-5 text-red-600 dark:text-red-400">
                            {connectError}
                        </div>
                    ) : null}
                </div>
            </div>

            {/* 3. 外部 Agent MCP 配置预设 */}
            <div className="rounded-xl border p-3.5 space-y-3" style={{ borderColor: theme.node.stroke }}>
                <div className="flex items-center gap-2">
                    <Cpu className="size-4 text-emerald-500" />
                    <span className="text-sm font-semibold leading-5">3. 外部 Agent 接入配置</span>
                </div>
                <div className="text-xs leading-5" style={{ color: theme.node.muted }}>
                    一键复制对应客户端配置，在外部智能体中直接调用画布：
                </div>
                <div className="grid gap-2.5">
                    {clientPresets.map((preset) => (
                        <div key={preset.title} className="rounded-lg border p-2.5 space-y-1.5" style={{ borderColor: theme.node.stroke }}>
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-stone-900 dark:text-stone-100">{preset.title}</span>
                                <Tooltip title="复制配置内容">
                                    <Button size="small" type="text" className="!h-6 !px-2 text-xs" icon={<Copy className="size-3.5" />} onClick={() => copyText(preset.code)}>
                                        复制
                                    </Button>
                                </Tooltip>
                            </div>
                            <div className="text-[11px] text-stone-500 dark:text-stone-400">{preset.desc}</div>
                            <pre className="overflow-x-auto rounded bg-stone-500/5 p-2 font-mono text-[11px] leading-4 text-stone-700 dark:text-stone-300">
                                {preset.code}
                            </pre>
                        </div>
                    ))}
                </div>
            </div>

            {/* 4. 标准协议能力速览 */}
            <div className="rounded-xl border p-3.5 space-y-3" style={{ borderColor: theme.node.stroke }}>
                <div className="flex items-center gap-2">
                    <Wrench className="size-4 text-purple-500" />
                    <span className="text-sm font-semibold leading-5">4. 标准能力与资源</span>
                </div>
                <div className="grid gap-2 text-xs" style={{ color: theme.node.muted }}>
                    <div className="flex items-start gap-2 rounded-lg border p-2" style={{ borderColor: theme.node.stroke }}>
                        <Database className="size-4 shrink-0 text-sky-500 mt-0.5" />
                        <div>
                            <div className="font-medium text-stone-900 dark:text-stone-100">MCP Resources (零轮次状态直供)</div>
                            <div className="mt-0.5 text-[11px]">
                                <code className="font-mono text-stone-600 dark:text-stone-400">canvas://current/state</code> 供 Agent 随时感知画布全量节点与拓扑关系。
                            </div>
                        </div>
                    </div>
                    <div className="flex items-start gap-2 rounded-lg border p-2" style={{ borderColor: theme.node.stroke }}>
                        <CheckCircle2 className="size-4 shrink-0 text-emerald-500 mt-0.5" />
                        <div>
                            <div className="font-medium text-stone-900 dark:text-stone-100">Core Tools (--core 精简原子工具集)</div>
                            <div className="mt-0.5 text-[11px]">
                                提供 <code className="font-mono">canvas_apply_ops</code>（批量增删改节点连线，支持一键撤销）、<code className="font-mono">canvas_get_selection</code> 等 10 大核心原子工具。
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
