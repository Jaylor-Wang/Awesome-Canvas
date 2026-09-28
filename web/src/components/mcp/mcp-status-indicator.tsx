import { Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

import { canvasThemes } from "@/lib/canvas-theme";
import { cn } from "@/lib/utils";
import { useMcpStore } from "@/stores/use-mcp-store";
import { useThemeStore } from "@/stores/use-theme-store";

/**
 * MCP 协议状态指示器
 *
 * 极简显示 MCP 连接状态。用户应通过 OMP 或 Claude Code CLI 控制画布。
 */
export function McpStatusIndicator() {
  const { t } = useTranslation();
  const theme = canvasThemes[useThemeStore((s) => s.theme)];
  const connected = useMcpStore((s) => s.connected);
  const clientCount = useMcpStore((s) => s.clientCount);

  return (
    <div
      className={cn("flex items-center gap-1.5 py-1 text-xs font-medium transition-colors")}
      style={{ color: connected ? theme.node.text : theme.node.muted }}
      title={connected
        ? t("mcp.status.connected", { count: clientCount })
        : t("mcp.status.ready")
      }
    >
      <Zap className="size-3" />
      <span>
        {connected
          ? t("mcp.status.labelConnected", { count: clientCount })
          : t("mcp.status.label")}
      </span>
    </div>
  );
}
