import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_PORT = 17371;
export const DEFAULT_ALLOWED_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"] as const;
export const CONFIG_DIR = path.join(os.homedir(), ".awesome-canvas");
export const CONFIG_FILE = path.join(CONFIG_DIR, "canvas-agent.json");
export const VERSION = readPackageVersion();
export const AGENT_PROMPT = fs.readFileSync(new URL("../agent-instructions.md", import.meta.url), "utf8");
const initializedWorkspaces = new Set<string>();

/** 合并默认本地来源、配置文件白名单与环境变量来源。 */
export function getAllowedOrigins(config: Pick<CanvasAgentConfig, "origins">): Set<string> {
    const origins = new Set<string>(DEFAULT_ALLOWED_ORIGINS);
    for (const origin of config.origins || []) {
        const trimmed = origin.trim();
        if (trimmed) origins.add(trimmed);
    }
    const envOrigins = process.env.CANVAS_ALLOWED_ORIGINS || "";
    for (const raw of envOrigins.split(",")) {
        const trimmed = raw.trim();
        if (trimmed) origins.add(trimmed);
    }
    return origins;
}

/** 判断请求 Origin 是否在允许列表中；无 Origin 的本地非浏览器客户端放行。 */
export function isAllowedOrigin(origin: string | undefined, config: Pick<CanvasAgentConfig, "origins">): boolean {
    if (!origin) return true;
    return getAllowedOrigins(config).has(origin);
}

export type SiteWorkspaceConfig = { workspacePath: string };
export type CanvasAgentConfig = {
    url: string;
    token: string;
    origins?: string[];
    workspace?: SiteWorkspaceConfig;
    mode?: "core" | "all";
    timeoutSeconds?: number;
};

/** 读取本地 Canvas Agent 配置，不存在时生成默认配置。 */
export function loadConfig(create = false): CanvasAgentConfig {
    try {
        const config = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as CanvasAgentConfig;
        if (config.workspace?.workspacePath?.includes(".infinite-canvas")) {
            config.workspace.workspacePath = config.workspace.workspacePath.replace(".infinite-canvas", ".awesome-canvas");
            saveConfig(config);
        }
        if (!config.mode) config.mode = "core";
        if (typeof config.timeoutSeconds !== "number") config.timeoutSeconds = 60;
        return config;
    } catch {
        const config: CanvasAgentConfig = {
            url: `http://127.0.0.1:${Number(process.env.PORT) || DEFAULT_PORT}`,
            token: crypto.randomBytes(18).toString("hex"),
            mode: "core",
            timeoutSeconds: 60,
        };
        if (create) saveConfig(config);
        return config;
    }
}

/** 将 Canvas Agent 配置写入用户配置目录。 */
export function saveConfig(config: CanvasAgentConfig) {
    writeConfigFile(CONFIG_DIR, CONFIG_FILE, config);
}

/** 写入配置并强制目录 0700、文件 0600，包括纠正已有宽松权限。 */
export function writeConfigFile(dir: string, file: string, config: CanvasAgentConfig) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(config, null, 2), { mode: 0o600 });
    fs.chmodSync(dir, 0o700);
    fs.chmodSync(file, 0o600);
}

/** 确保站点级工作空间存在并已初始化。 */
export function ensureSiteWorkspace(config: CanvasAgentConfig) {
    const current = config.workspace;
    if (current?.workspacePath) {
        const workspacePath = resolveWorkspacePath(current.workspacePath);
        initializeWorkspace(workspacePath);
        return { ...current, workspacePath };
    }
    const workspacePath = path.join(CONFIG_DIR, "workspaces", "site");
    config.workspace = { workspacePath };
    initializeWorkspace(workspacePath);
    saveConfig(config);
    return { workspacePath };
}

/** 更新站点级工作空间配置。 */
export function updateSiteWorkspace(config: CanvasAgentConfig, patch: Partial<SiteWorkspaceConfig>) {
    const current = ensureSiteWorkspace(config);
    const workspacePath = patch.workspacePath ? resolveWorkspacePath(patch.workspacePath) : current.workspacePath;
    config.workspace = { workspacePath };
    initializeWorkspace(workspacePath);
    saveConfig(config);
    return config.workspace;
}

/** 创建工作空间目录并写入默认 AGENTS.md。 */
function initializeWorkspace(workspacePath: string) {
    if (initializedWorkspaces.has(workspacePath)) return;
    fs.mkdirSync(workspacePath, { recursive: true });
    const instructionsFile = path.join(workspacePath, "AGENTS.md");
    const current = fs.existsSync(instructionsFile) ? fs.readFileSync(instructionsFile, "utf8") : "";
    if (!current || current.startsWith("# Awesome Canvas Agent")) fs.writeFileSync(instructionsFile, AGENT_PROMPT);
    initializedWorkspaces.add(workspacePath);
}

/** 将用户输入的工作空间路径解析为绝对路径。 */
function resolveWorkspacePath(value: string) {
    if (value === "~") return os.homedir();
    if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
    return path.resolve(value);
}

/** 从当前包信息中读取 Canvas Agent 版本号。 */
function readPackageVersion() {
    try {
        const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string };
        return pkg.version || "0.0.0";
    } catch {
        return "0.0.0";
    }
}
