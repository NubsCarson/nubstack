FROM node:26-slim AS builder

WORKDIR /src
RUN npm install -g pnpm@10.24.0

COPY . .

RUN pnpm install --frozen-lockfile \
  && pnpm build \
  && pnpm pack:npm \
  && cd /src/dist/npm-nubstack \
  && npm install --omit=dev --no-audit --no-fund

FROM node:26-slim AS runtime

RUN groupadd --gid 10001 nubstack \
  && useradd --uid 10001 --gid 10001 --home-dir /data --shell /usr/sbin/nologin nubstack \
  && mkdir -p /data \
  && chown 10001:10001 /data \
  && chmod 0700 /data

WORKDIR /app
COPY --from=builder --chown=10001:10001 /src/dist/npm-nubstack /app

ENV NODE_ENV=production \
  NUBSTACK_DATA_DIR=/data \
  NUBSTACK_PORT=4190

USER 10001:10001
VOLUME ["/data"]
EXPOSE 4180 4190

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.NUBSTACK_PORT || '4190') + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["node", "/app/dist/cli.mjs"]
CMD ["sync", "relay", "--host", "0.0.0.0", "--port", "4190", "--data-dir", "/data"]
