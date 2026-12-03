# 构建 Vite 前端产物。
FROM oven/bun:1.3.13 AS web-build

WORKDIR /app/web
COPY web/package.json web/bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --cache-dir=/root/.bun/install/cache
COPY VERSION /app/VERSION
COPY CHANGELOG.md /app/CHANGELOG.md
COPY web ./
RUN bun run build

# 构建本地网关与工作区持久化服务（canvas-mcp）。
FROM node:22-alpine AS mcp-build

WORKDIR /app/canvas-mcp
COPY canvas-mcp/package.json canvas-mcp/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY canvas-mcp ./
RUN npm run build && npm prune --omit=dev

# 运行镜像：内置静态前端与本地 canvas-mcp 网关，开箱即用支持工程与资产持久化。
FROM nginx:1.27-alpine

RUN apk add --no-cache nodejs
COPY --from=web-build /app/web/dist /usr/share/nginx/html
COPY --from=mcp-build /app/canvas-mcp/dist /app/canvas-mcp/dist
COPY --from=mcp-build /app/canvas-mcp/node_modules /app/canvas-mcp/node_modules
COPY --from=mcp-build /app/canvas-mcp/package.json /app/canvas-mcp/package.json
COPY --from=mcp-build /app/canvas-mcp/agent-instructions.md /app/canvas-mcp/agent-instructions.md
COPY VERSION /app/VERSION
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY web/docker-entrypoint.sh /docker-entrypoint.d/40-runtime-config.sh
RUN chmod +x /docker-entrypoint.d/40-runtime-config.sh && mkdir -p /app/Assets

ENV CANVAS_ASSETS_DIR=/app/Assets
EXPOSE 3000
