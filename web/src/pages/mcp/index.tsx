import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card, Radio, Table, Tag } from "antd";
import { Check, Copy, Radio as RadioIcon, ShieldAlert, Sparkles, Terminal, Wrench } from "lucide-react";

import { useCopyText } from "@/hooks/use-copy-text";
import { getGatewayEndpoint, resolveGatewayWsUrl, subscribeGatewayEndpointChange } from "@/services/gateway-endpoint";
import { useMcpStore } from "@/stores/use-mcp-store";

const OMP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "awesome-canvas": {
      "command": "node",
      "args": [
        "E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js",
        "mcp",
        "--core"
      ]
    }
  }
}`;

const ANTIGRAVITY_CLI_SNIPPET = `agy mcp add awesome-canvas -- node "E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js" mcp --core`;

const ANTIGRAVITY_CONFIG_SNIPPET = OMP_CONFIG_SNIPPET;

const GATEWAY_START_SNIPPET = `cd canvas-mcp && npm start`;

const CORE_TOOLS = [
    {
        name: "canvas_get_state",
        descZh: "读取当前活跃画布的快照（节点、连线、视口与选中态）。支持 revision 增量缓存短路、nodeTypes 过滤与 summaryOnly 轻量概览。",
        descEn: "Read canvas snapshot. Supports revision caching, nodeTypes filtering, and lightweight summaryOnly mode.",
        tag: "只读缓存",
        readOnly: true,
    },
    {
        name: "canvas_apply_ops",
        descZh: "原子批量修改画布（建点、改属性、删点、连线、改视口），回传各操作分配的 ID 明细 appliedOps，具备顶栏 Undo 保护。",
        descEn: "Atomic batch mutations returning appliedOps with generated IDs, protected by topbar Undo and 120s timeout.",
        tag: "核心写入",
        readOnly: false,
    },
    {
        name: "canvas_create_generation_flow",
        descZh: "智能生成工作流编排。支持复用已有提示词节点（promptNodeId）、多模态角色语义连线与锚点相对排版。",
        descEn: "Generation flow orchestration supporting prompt node reuse, multimodal reference roles, and anchor layout.",
        tag: "流程编排",
        readOnly: false,
    },
    {
        name: "canvas_run_generation",
        descZh: "触发画布中指定配置节点的生成任务（生图/生视频/生音频），启动模型生成。",
        descEn: "Trigger generation task (image/video/audio) on specified canvas node.",
        tag: "生成控制",
        readOnly: false,
    },
    {
        name: "generation_get_status",
        descZh: "查询当前节点生成状态，支持 wait: true 挂起等待至完成或超时，大幅减少无意义轮询。",
        descEn: "Query generation status, supporting wait: true long-polling until completion or timeout.",
        tag: "状态轮询",
        readOnly: true,
    },
    {
        name: "canvas_list_projects",
        descZh: "列出当前浏览器本地所有的画布工程（ID、标题与修改时间）。",
        descEn: "List all canvas projects stored in the local workspace.",
        tag: "工程检索",
        readOnly: true,
    },
    {
        name: "site_navigate",
        descZh: "控制网页导航切换到指定页面，支持传入 projectId 直接进入对应画布，或传入 path 切换路由（如 /assets, /config）。",
        descEn: "Navigate browser page. Supports direct entry via projectId or route switching via path (e.g. /assets, /config).",
        tag: "页面控制",
        readOnly: false,
    },
    {
        name: "prompts_search",
        descZh: "检索本地提示词模板（生图/生视频），支持关键词搜索与按模板在画布直接创建节点。",
        descEn: "Search local prompt templates (image/video), with support for directly creating nodes on canvas.",
        tag: "模板与建点",
        readOnly: false,
    },
    {
        name: "assets_list",
        descZh: "获取本地资产库资产列表，包含已沉淀的图片、视频与文本。",
        descEn: "List media assets stored in local asset library.",
        tag: "资产检索",
        readOnly: true,
    },
    {
        name: "assets_add",
        descZh: "将外部图片/文本或指定画布节点成果（nodeId）直接沉淀保存到本地资产库。",
        descEn: "Save external image/text or canvas node output directly into local asset library via nodeId.",
        tag: "资产沉淀",
        readOnly: false,
    },
];

export default function McpDocsPage() {
    const { i18n } = useTranslation();
    const copyText = useCopyText();
    const connected = useMcpStore((state) => state.connected);
    const clientCount = useMcpStore((state) => state.clientCount);
    const [selectedClient, setSelectedClient] = useState<"omp" | "antigravity">("omp");
    const [copiedKey, setCopiedKey] = useState<string | null>(null);
    const [gatewayEndpoint, setGatewayEndpointState] = useState(getGatewayEndpoint);
    const [gatewayStatus, setGatewayStatus] = useState<{
        online: boolean;
        clients: number;
        hasCanvas: boolean;
    } | null>(null);

    useEffect(() => {
        let active = true;
        const probeGateway = async () => {
            const endpoint = getGatewayEndpoint();
            setGatewayEndpointState(endpoint);
            try {
                const res = await fetch(`${endpoint}/health`);
                if (!res.ok) throw new Error("gateway offline");
                const data = (await res.json()) as { ok?: boolean; clients?: number; hasCanvas?: boolean };
                if (active && data.ok) {
                    const clients = typeof data.clients === "number" ? data.clients : data.hasCanvas ? 1 : 0;
                    setGatewayStatus({
                        online: true,
                        clients,
                        hasCanvas: Boolean(data.hasCanvas),
                    });
                    useMcpStore.getState().setMcpState({
                        connected: true,
                        clientCount: clients,
                    });
                }
            } catch {
                if (active) {
                    setGatewayStatus({
                        online: false,
                        clients: 0,
                        hasCanvas: false,
                    });
                }
            }
        };

        void probeGateway();
        const timer = setInterval(probeGateway, 3000);
        const unsubscribe = subscribeGatewayEndpointChange(() => void probeGateway());
        return () => {
            active = false;
            clearInterval(timer);
            unsubscribe();
        };
    }, []);

    const isZh = i18n.language.startsWith("zh");
    const isOnline = gatewayStatus ? gatewayStatus.online : connected;
    const activeClients = gatewayStatus ? gatewayStatus.clients : clientCount;
    const hasCanvas = gatewayStatus ? gatewayStatus.hasCanvas : connected;
    const badgeStatus = isOnline ? "success" : "warning";
    const wsDisplayUrl = resolveGatewayWsUrl(gatewayEndpoint, "/canvas-bridge");
    const badgeText = isOnline
        ? hasCanvas || activeClients > 0
            ? isZh
                ? `已连接 (${activeClients} 画布)`
                : `Connected (${activeClients})`
            : isZh
              ? "服务运行中 (等待打开画布)"
              : "Running (Ready)"
        : isZh
          ? `未连接 (${gatewayEndpoint})`
          : `Offline (${gatewayEndpoint})`;

    const handleCopy = (key: string, text: string) => {
        copyText(text);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(null), 2000);
    };

    const columns = [
        {
            title: isZh ? "工具名称" : "Tool Name",
            dataIndex: "name",
            key: "name",
            render: (name: string) => <code className="rounded bg-stone-100 px-2 py-0.5 font-mono text-xs font-semibold text-amber-600 dark:bg-stone-800 dark:text-amber-400">{name}</code>,
        },
        {
            title: isZh ? "属性" : "Type",
            dataIndex: "tag",
            key: "tag",
            width: 120,
            render: (_: string, row: (typeof CORE_TOOLS)[number]) => (
                <Tag color={row.readOnly ? "blue" : "orange"} className="m-0 text-xs">
                    {row.tag}
                </Tag>
            ),
        },
        {
            title: isZh ? "功能描述" : "Description",
            key: "desc",
            render: (_: unknown, row: (typeof CORE_TOOLS)[number]) => <span className="text-xs leading-relaxed text-stone-600 dark:text-stone-400">{isZh ? row.descZh : row.descEn}</span>,
        },
    ];

    return (
        <main className="h-full overflow-y-auto bg-background text-stone-950 dark:text-stone-100">
            <div className="mx-auto max-w-6xl px-6 py-8">
                {/* 顶栏标题与网关状态 */}
                <div className="mb-8 flex flex-col justify-between gap-4 border-b border-stone-200 pb-6 dark:border-stone-800 md:flex-row md:items-center">
                    <div>
                        <div className="flex items-center gap-3">
                            <div className="flex size-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-500 dark:bg-amber-400/10 dark:text-amber-400">
                                <Terminal className="size-5" />
                            </div>
                            <div>
                                <h1 className="text-2xl font-semibold tracking-tight">{isZh ? "MCP 配置文档" : "MCP Documentation"}</h1>
                                <p className="text-sm text-stone-500 dark:text-stone-400">{isZh ? "Model Context Protocol · 智能体驱动的极限画布控制协议" : "Model Context Protocol · Agent-driven awesome canvas control"}</p>
                            </div>
                        </div>
                    </div>

                    {/* 实时连接状态卡片 */}
                    <div className="flex items-center gap-3 rounded-lg border border-stone-200 bg-stone-50/60 px-4 py-2.5 dark:border-stone-800 dark:bg-stone-900/60">
                        <RadioIcon className="size-4 text-stone-400" />
                        <div className="text-xs">
                            <div className="font-medium text-stone-700 dark:text-stone-300">
                                {isZh ? "本地网关状态：" : "Gateway Status: "}
                                <Badge status={badgeStatus} text={badgeText} />
                            </div>
                            <div className="text-[11px] text-stone-400">{wsDisplayUrl}</div>
                        </div>
                    </div>
                </div>

                {/* 快速起步：双进程架构 */}
                <div className="mb-10 grid gap-6 md:grid-cols-2">
                    {/* 步骤 1：启动网关 */}
                    <Card size="small" className="border-stone-200 shadow-none dark:border-stone-800 dark:bg-stone-900/40">
                        <div className="mb-3 flex items-center justify-between">
                            <div className="flex items-center gap-2 font-medium text-stone-900 dark:text-stone-100">
                                <span className="flex size-5 items-center justify-center rounded-full bg-amber-500/15 text-xs font-bold text-amber-600 dark:text-amber-400">1</span>
                                <span>{isZh ? "终端 A：本地 MCP 服务" : "Terminal A: Local MCP Gateway"}</span>
                                {isOnline && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-normal text-emerald-600 dark:text-emerald-400">{isZh ? "已自动就绪" : "Auto-Ready"}</span>}
                            </div>
                            <Button size="small" type="text" icon={copiedKey === "start" ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />} onClick={() => handleCopy("start", GATEWAY_START_SNIPPET)}>
                                {isZh ? "复制" : "Copy"}
                            </Button>
                        </div>
                        <p className="mb-3 text-xs text-stone-500 dark:text-stone-400">
                            {isOnline
                                ? isZh
                                    ? "开发态已由 Vite 守护进程随前端自动拉起（监听 17371 端口），无需手动执行终端 A。在独立或生产环境中可通过下方命令启动："
                                    : "Auto-started by Vite dev supervisor on port 17371. In standalone environments, start manually via:"
                                : isZh
                                  ? "在项目根目录下启动常驻后台网关进程，默认监听 17371 端口，浏览器自动握手全双工长连接："
                                  : "Start daemon server listening on port 17371 with WebSocket bridge support:"}
                        </p>
                        <pre className="overflow-x-auto rounded bg-stone-900 p-3 font-mono text-xs text-stone-200">
                            <code>{GATEWAY_START_SNIPPET}</code>
                        </pre>
                    </Card>

                    {/* 步骤 2：配置客户端 */}
                    <Card size="small" className="border-stone-200 shadow-none dark:border-stone-800 dark:bg-stone-900/40">
                        <div className="mb-3 flex items-center justify-between">
                            <div className="flex items-center gap-2 font-medium text-stone-900 dark:text-stone-100">
                                <span className="flex size-5 items-center justify-center rounded-full bg-amber-500/15 text-xs font-bold text-amber-600 dark:text-amber-400">2</span>
                                <span>{isZh ? "终端 B：智能体 CLI 接入" : "Terminal B: Connect Agent CLI"}</span>
                            </div>
                            <Radio.Group
                                size="small"
                                value={selectedClient}
                                onChange={(e) => setSelectedClient(e.target.value)}
                                optionType="button"
                                buttonStyle="solid"
                                options={[
                                    { label: "OMP", value: "omp" },
                                    { label: "Antigravity", value: "antigravity" },
                                ]}
                            />
                        </div>

                        {selectedClient === "omp" ? (
                            <>
                                <div className="mb-2 flex items-center justify-between">
                                    <span className="text-xs text-stone-500 dark:text-stone-400">
                                        {isZh
                                            ? "将示例保存到 ~/.omp/agent/mcp.json。如果已有 mcpServers，将 awesome-canvas 条目合并进去。"
                                            : "Save the example to ~/.omp/agent/mcp.json. If mcpServers already exists, merge the awesome-canvas entry into it."}
                                    </span>
                                    <Button size="small" type="text" icon={copiedKey === "omp" ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />} onClick={() => handleCopy("omp", OMP_CONFIG_SNIPPET)}>
                                        {isZh ? "复制配置" : "Copy"}
                                    </Button>
                                </div>
                                <pre className="max-h-48 overflow-x-auto rounded bg-stone-900 p-3 font-mono text-xs text-stone-200">
                                    <code>{OMP_CONFIG_SNIPPET}</code>
                                </pre>
                            </>
                        ) : (
                            <div className="space-y-3">
                                <div>
                                    <div className="mb-2 flex items-center justify-between">
                                        <span className="text-xs text-stone-500 dark:text-stone-400">{isZh ? "终端一键注册（自动写入 ~/.gemini/config/mcp_config.json）：" : "Run in terminal to register (writes ~/.gemini/config/mcp_config.json):"}</span>
                                        <Button
                                            size="small"
                                            type="text"
                                            icon={copiedKey === "antigravity-cli" ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                                            onClick={() => handleCopy("antigravity-cli", ANTIGRAVITY_CLI_SNIPPET)}
                                        >
                                            {isZh ? "复制命令" : "Copy"}
                                        </Button>
                                    </div>
                                    <pre className="overflow-x-auto rounded bg-stone-900 p-3 font-mono text-xs text-stone-200">
                                        <code>{ANTIGRAVITY_CLI_SNIPPET}</code>
                                    </pre>
                                </div>
                                <div>
                                    <div className="mb-2 flex items-center justify-between">
                                        <span className="text-xs text-stone-500 dark:text-stone-400">
                                            {isZh ? "或手动写入 ~/.gemini/config/mcp_config.json（CLI / IDE / App 通用）：" : "Or add manually to ~/.gemini/config/mcp_config.json (CLI / IDE / App):"}
                                        </span>
                                        <Button
                                            size="small"
                                            type="text"
                                            icon={copiedKey === "antigravity-json" ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                                            onClick={() => handleCopy("antigravity-json", ANTIGRAVITY_CONFIG_SNIPPET)}
                                        >
                                            {isZh ? "复制配置" : "Copy"}
                                        </Button>
                                    </div>
                                    <pre className="max-h-44 overflow-x-auto rounded bg-stone-900 p-3 font-mono text-xs text-stone-200">
                                        <code>{ANTIGRAVITY_CONFIG_SNIPPET}</code>
                                    </pre>
                                </div>
                            </div>
                        )}
                    </Card>
                </div>

                {/* 架构特性说明 */}
                <div className="mb-10 grid gap-4 md:grid-cols-3">
                    <div className="rounded-lg border border-stone-200 bg-stone-50/40 p-4 dark:border-stone-800 dark:bg-stone-900/20">
                        <div className="mb-2 flex items-center gap-2 text-stone-900 dark:text-stone-100">
                            <Sparkles className="size-4 text-amber-500" />
                            <h3 className="font-medium">{isZh ? "目标客户端专注" : "Dedicated Agent Support"}</h3>
                        </div>
                        <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                            {isZh ? "专注 OMP 与 Antigravity 两大专业智能体，去除冗余私有插件，统一走标准 Model Context Protocol。" : "Optimized specifically for OMP and Antigravity over standard Model Context Protocol."}
                        </p>
                    </div>

                    <div className="rounded-lg border border-stone-200 bg-stone-50/40 p-4 dark:border-stone-800 dark:bg-stone-900/20">
                        <div className="mb-2 flex items-center gap-2 text-stone-900 dark:text-stone-100">
                            <ShieldAlert className="size-4 text-emerald-500" />
                            <h3 className="font-medium">{isZh ? "原子写入与 Undo 保护" : "Atomic Ops & Undo Safety"}</h3>
                        </div>
                        <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                            {isZh ? "外部智能体批量修改画布时自动保留前置快照，顶栏显示 Undo 撤销条；撤销后即时回刷智能体缓存，杜绝幻觉。" : "External mutations record pre-snapshots. A top-bar Undo banner enables instant revert and syncs back."}
                        </p>
                    </div>

                    <div className="rounded-lg border border-stone-200 bg-stone-50/40 p-4 dark:border-stone-800 dark:bg-stone-900/20">
                        <div className="mb-2 flex items-center gap-2 text-stone-900 dark:text-stone-100">
                            <Wrench className="size-4 text-blue-500" />
                            <h3 className="font-medium">{isZh ? "精简核心工具集 (--core)" : "Streamlined Core Tools"}</h3>
                        </div>
                        <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                            {isZh ? "主推 10 个高频原子工具，避免大模型上下文膨胀与工具选择困惑，所有批量写入均收敛至 canvas_apply_ops。" : "10 high-frequency atomic tools prevent model context blowup and tool selection confusion."}
                        </p>
                    </div>
                </div>

                {/* 核心原子工具集一览表 */}
                <div className="rounded-lg border border-stone-200 bg-card p-5 dark:border-stone-800">
                    <div className="mb-4 flex items-center justify-between">
                        <div>
                            <h2 className="text-base font-semibold">{isZh ? "核心 10 大原子工具手册 (--core)" : "Core 10 Atomic Tools Reference (--core)"}</h2>
                            <p className="text-xs text-stone-500 dark:text-stone-400">
                                {isZh ? "外部智能体通过 stdio 标准输出直接调用以下工具，控制网页画布与生成流：" : "External agents invoke the following tools to manipulate canvas and generation workflows:"}
                            </p>
                        </div>
                        <Tag color="cyan">10 Tools</Tag>
                    </div>
                    <Table dataSource={CORE_TOOLS.map((tool) => ({ ...tool, key: tool.name }))} columns={columns} pagination={false} size="small" className="overflow-x-auto" />
                </div>
            </div>
        </main>
    );
}
