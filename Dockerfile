# The MCP server, over HTTP. Settings: docs/setup.md.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor ./vendor
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE COPYRIGHT ./
COPY skills ./skills
USER node
ENV NODE_ENV=production OLLIE_MCP_HOST=0.0.0.0 OLLIE_MCP_PORT=3100
EXPOSE 3100
HEALTHCHECK CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.OLLIE_MCP_PORT}/mcp/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["serve"]
