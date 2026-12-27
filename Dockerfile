FROM caddy:2-alpine AS caddy
FROM node:24-bookworm-slim AS app

WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/app/data/krikbuzz.sqlite

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /app/data && chown node:node /app/data

COPY src/ ./src/
COPY public/ ./public/

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/server.js"]

FROM app AS gateway
ENV PORT=3001
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/gateway-server.js"]

FROM app AS northflank-origin
COPY --from=caddy /usr/bin/caddy /usr/local/bin/caddy
COPY ops/northflank/Caddyfile ops/northflank/run-origin.sh /app/ops/
USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:8080/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bash", "/app/ops/run-origin.sh"]

FROM app AS default
