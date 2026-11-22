import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import net from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";
import { defineConfig, type Plugin } from "vite";
import { parseChangelog } from "./src/lib/release";

function getLatestSourceMtimeMs(dir: string): number {
    let latest = 0;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = resolve(dir, entry.name);
        if (entry.isDirectory()) {
            latest = Math.max(latest, getLatestSourceMtimeMs(fullPath));
        } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
            latest = Math.max(latest, statSync(fullPath).mtimeMs);
        }
    }
    return latest;
}

const webDir = dirname(fileURLToPath(import.meta.url));
const localVersion = readFileSync(resolve(webDir, "../VERSION"), "utf8").trim() || "dev";
const localChangelog = readFileSync(resolve(webDir, "../CHANGELOG.md"), "utf8");

function localVersionManifest(): Plugin {
    return {
        name: "local-version-manifest",
        configureServer(server) {
            server.middlewares.use("/VERSION", (_req, res) => {
                res.setHeader("Content-Type", "text/plain; charset=utf-8");
                res.end(localVersion);
            });
        },
        generateBundle() {
            this.emitFile({ type: "asset", fileName: "VERSION", source: localVersion });
        },
    };
}

/** 守护插件：开发模式下随前端自动静默拉起 canvas-mcp 网关（端口 17371），退出时自动释放。 */
function canvasGatewayPlugin(): Plugin {
    let gatewayProcess: ChildProcess | null = null;

    const checkPortAlive = (port: number): Promise<boolean> => {
        return new Promise((resolve) => {
            const socket = net.createConnection({ port, host: "127.0.0.1" }, () => {
                socket.destroy();
                resolve(true);
            });
            socket.on("error", () => {
                socket.destroy();
                resolve(false);
            });
            socket.setTimeout(150, () => {
                socket.destroy();
                resolve(false);
            });
        });
    };

    const cleanup = () => {
        if (gatewayProcess && !gatewayProcess.killed) {
            try {
                gatewayProcess.kill();
            } catch {}
            gatewayProcess = null;
        }
    };

    return {
        name: "canvas-mcp-gateway-supervisor",
        apply: "serve",
        configureServer(server) {
            if (process.env.VITEST || process.env.CANVAS_MCP_AUTO_START === "false" || process.env.DISABLE_CANVAS_MCP === "true") {
                return;
            }

            server.httpServer?.on("close", cleanup);
            process.once("exit", cleanup);
            process.once("SIGINT", cleanup);
            process.once("SIGTERM", cleanup);

            // 异步后台并发探活与拉起网关，不阻塞 Vite 主线程启动与端口就绪
            void (async () => {
                const isAlive = await checkPortAlive(17371);
                if (isAlive) {
                    server.config.logger.info("[canvas-mcp] Existing gateway detected on port 17371 (keeping active)", { timestamp: true });
                    return;
                }

                const mcpDir = resolve(webDir, "../canvas-mcp");
                const distEntry = resolve(mcpDir, "dist/index.js");
                const tsxCli = resolve(mcpDir, "node_modules/tsx/dist/cli.mjs");
                const srcEntry = resolve(mcpDir, "src/index.ts");

                let execArgs: string[] = [];
                const hasDist = existsSync(distEntry);
                const hasTsx = existsSync(tsxCli) && existsSync(srcEntry);

                if (hasDist && hasTsx) {
                    const distMtime = statSync(distEntry).mtimeMs;
                    const srcMtime = getLatestSourceMtimeMs(resolve(mcpDir, "src"));
                    execArgs = srcMtime > distMtime ? [tsxCli, srcEntry] : [distEntry];
                } else if (hasDist) {
                    execArgs = [distEntry];
                } else if (hasTsx) {
                    execArgs = [tsxCli, srcEntry];
                } else {
                    server.config.logger.warn("[canvas-mcp] Neither dist/index.js nor tsx found. Gateway auto-start skipped.", { timestamp: true });
                    return;
                }

                try {
                    gatewayProcess = spawn(process.execPath, execArgs, {
                        cwd: mcpDir,
                        stdio: ["ignore", "pipe", "pipe"],
                        env: { ...process.env, PORT: "17371" },
                    });

                    gatewayProcess.stdout?.on("data", (chunk: Buffer) => {
                        const text = chunk.toString();
                        for (const rawLine of text.split("\n")) {
                            const line = rawLine.trim();
                            if (line) {
                                server.config.logger.info(`[canvas-mcp] ${line}`, { timestamp: true });
                            }
                        }
                    });

                    gatewayProcess.stderr?.on("data", (chunk: Buffer) => {
                        const text = chunk.toString();
                        for (const rawLine of text.split("\n")) {
                            const line = rawLine.trim();
                            if (line) {
                                server.config.logger.warn(`[canvas-mcp] ${line}`, { timestamp: true });
                            }
                        }
                    });

                    gatewayProcess.on("exit", (code) => {
                        if (code !== 0 && code !== null) {
                            server.config.logger.warn(`[canvas-mcp] Process exited with code ${code}`, { timestamp: true });
                        }
                    });
                } catch (err) {
                    server.config.logger.error(`[canvas-mcp] Failed to launch gateway: ${String(err)}`, { timestamp: true });
                }
            })();
        },
    };
}

export default defineConfig({
    base: process.env.VITE_BASE || "/",
    plugins: [
        react(),
        localVersionManifest(),
        canvasGatewayPlugin(),
        ...(process.env.ANALYZE === "true" ? [visualizer({ open: false, filename: "dist/stats.html", gzipSize: true })] : []),
    ],
    resolve: {
        alias: {
            "@": resolve(webDir, "src"),
        },
    },
    build: {
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (id.includes("node_modules/antd") || id.includes("node_modules/@ant-design") || id.includes("node_modules/@rc-component")) {
                        return "vendor-antd";
                    }
                },
            },
        },
    },
    define: {
        __APP_VERSION__: JSON.stringify(localVersion),
        __APP_RELEASES__: JSON.stringify(parseChangelog(localChangelog)),
    },
});
