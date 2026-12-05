# syntax=docker/dockerfile:1.7
# Aether — single-container media discovery and stream routing engine.
# Three stages: install deps → typecheck + bundle → minimal runtime with no node_modules.
# The output is plain JavaScript and static files, the same on every architecture, so the
# first two stages run once on the build machine's own platform. The runtime stage has no
# RUN steps, so a multi-arch build never needs CPU emulation.

ARG NODE_VERSION=22

# ---- 1. deps: install the workspace once, cached by lockfile ----
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS deps
WORKDIR /src
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund

# ---- 2. build: typecheck, bundle the server, build the UI ----
FROM deps AS build
COPY . .
RUN npm run typecheck && npm run build && mkdir -p /out/data

# ---- 3. runtime: bundled server + static UI only ----
FROM node:${NODE_VERSION}-alpine AS runtime
LABEL org.opencontainers.image.title="Aether" \
      org.opencontainers.image.description="Media discovery and stream routing for Gopeed and Silo" \
      org.opencontainers.image.source="https://github.com/jemish54/aether" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/app/data \
    WEB_DIR=/app/web

WORKDIR /app
COPY --from=build --chown=node:node /src/server/dist/ ./server/
COPY --from=build --chown=node:node /src/web/dist/ ./web/
# An empty, node-owned data folder, without a RUN step.
COPY --from=build --chown=node:node /out/data/ ./data/

USER node
VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1

STOPSIGNAL SIGTERM
# Source maps cost ~64 MB of RSS when enabled (24 MB idle without them).
# For readable stack traces while debugging: -e NODE_OPTIONS=--enable-source-maps
CMD ["node", "server/index.mjs"]
