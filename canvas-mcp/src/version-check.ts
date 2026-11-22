import { VERSION } from "./config.js";
import { logger } from "./utils/logger.js";

/** 输出当前 Canvas MCP Server 运行版本。 */
export function checkVersions() {
    logger.info("Canvas MCP Server version", { version: VERSION });
}
