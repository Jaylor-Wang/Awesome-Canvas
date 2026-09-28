import { execFile, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";

import { VERSION } from "./config.js";
import { logger } from "./utils/logger.js";

const execFileAsync = promisify(execFile);

/** 输出当前版本，并在后台检查 npm 最新版本。 */
export function checkVersions() {
    logger.info("Canvas MCP Server version", { version: VERSION });
    void checkLatestVersions();
}

/** 查询 npm，提醒升级不再维护的旧版本。 */
async function checkLatestVersions() {
    try {
        const latestAgent = await npmVersion("canvas-mcp");
        if (isOlder(VERSION, latestAgent)) logger.warn(`Update available: Canvas MCP ${VERSION} -> ${latestAgent}`);
    } catch {
        // Ignore version check failure in offline / local environments
    }
}

/** 读取本机命令输出中的语义版本号。 */
function commandVersion(command: string) {
    try {
        return execFileSync(command, ["--version"], { encoding: "utf8", timeout: 5_000 }).match(/\d+\.\d+\.\d+/)?.[0] || "";
    } catch {
        return "";
    }
}

/** 读取 npm 包的最新版本。 */
async function npmVersion(name: string) {
    const command = process.platform === "win32" ? "npm.cmd" : "npm";
    const { stdout } = await execFileAsync(command, ["view", name, "version"], { encoding: "utf8", timeout: 10_000 });
    return stdout.trim();
}

/** 比较仅包含数字段的稳定版语义版本。 */
function isOlder(current: string, latest: string) {
    const left = current.split(".").map(Number);
    const right = latest.split(".").map(Number);
    for (let index = 0; index < Math.max(left.length, right.length); index++) {
        if ((left[index] || 0) !== (right[index] || 0)) return (left[index] || 0) < (right[index] || 0);
    }
    return false;
}
