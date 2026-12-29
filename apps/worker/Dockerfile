# syntax=docker/dockerfile:1.4

FROM node:26-slim AS base
WORKDIR /app
COPY package.json ./
RUN npm install -g "$(node -p 'require("./package.json").packageManager')" && rm package.json

FROM base AS builder

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY patches ./patches
COPY packages/protocol/package.json ./packages/protocol/package.json
COPY packages/protocol/tsconfig.json ./packages/protocol/tsconfig.json
COPY packages/protocol/tsconfig.build.json ./packages/protocol/tsconfig.build.json
COPY packages/billing/package.json ./packages/billing/package.json
COPY packages/billing/tsconfig.json ./packages/billing/tsconfig.json
COPY packages/billing/tsconfig.build.json ./packages/billing/tsconfig.build.json
COPY packages/billing/scripts ./packages/billing/scripts
COPY packages/infra/package.json ./packages/infra/package.json
COPY packages/infra/tsconfig.json ./packages/infra/tsconfig.json
COPY packages/infra/tsconfig.build.json ./packages/infra/tsconfig.build.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/db/tsconfig.json ./packages/db/tsconfig.json
COPY packages/db/tsconfig.build.json ./packages/db/tsconfig.build.json
COPY packages/core/package.json ./packages/core/package.json
COPY packages/core/tsconfig.json ./packages/core/tsconfig.json
COPY packages/core/tsconfig.build.json ./packages/core/tsconfig.build.json
COPY packages/media/package.json ./packages/media/package.json
COPY packages/media/tsconfig.json ./packages/media/tsconfig.json
COPY packages/media/tsconfig.build.json ./packages/media/tsconfig.build.json
COPY packages/model-runtime/package.json ./packages/model-runtime/package.json
COPY packages/model-runtime/tsconfig.json ./packages/model-runtime/tsconfig.json
COPY packages/model-runtime/tsconfig.build.json ./packages/model-runtime/tsconfig.build.json
COPY packages/sandbox-controller/package.json ./packages/sandbox-controller/package.json
COPY packages/sandbox-controller/tsconfig.json ./packages/sandbox-controller/tsconfig.json
COPY packages/sandbox-controller/tsconfig.build.json ./packages/sandbox-controller/tsconfig.build.json
COPY apps/worker/package.json ./apps/worker/package.json

ARG COHUB_REQUIRE_BILLING_SDK
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  --mount=type=secret,id=gitea_npm_token \
  pnpm config set store-dir /pnpm/store && \
  pnpm install --frozen-lockfile --ignore-scripts --filter @cohub/worker... && \
  GITEA_NPM_TOKEN="$(cat /run/secrets/gitea_npm_token 2>/dev/null || true)" \
  node packages/billing/scripts/install-sdk.mjs

COPY packages/protocol ./packages/protocol
COPY packages/billing ./packages/billing
COPY packages/infra ./packages/infra
COPY packages/db ./packages/db
COPY packages/core ./packages/core
COPY packages/media ./packages/media
COPY packages/model-runtime ./packages/model-runtime
COPY packages/sandbox-controller ./packages/sandbox-controller
COPY apps/worker/src ./apps/worker/src
COPY apps/worker/tsconfig.json apps/worker/tsconfig.build.json ./apps/worker/

RUN pnpm --filter @cohub/worker... build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  --mount=type=secret,id=gitea_npm_token \
  pnpm --filter @cohub/worker --prod deploy /prod/worker && \
  GITEA_NPM_TOKEN="$(cat /run/secrets/gitea_npm_token 2>/dev/null || true)" \
  node packages/billing/scripts/install-sdk.mjs /prod/worker/node_modules/@cohub/billing
RUN if [ "$COHUB_REQUIRE_BILLING_SDK" = 1 ]; then \
    node --input-type=module -e 'await import("/prod/worker/node_modules/@cohub/billing/dist/talesofai/provider.js")'; \
  fi

# Workspace usage scanner. A fork of pdu 0.24.0 that counts hardlinks by inode
# instead of keeping their paths (bounding memory on hardlink-heavy workspaces)
# and walks paths past PATH_MAX via dirfd syscalls:
# https://github.com/markbang/parallel-disk-usage/releases/tag/0.24.0-cohub.2
# It still reports version 0.24.0. Only amd64 binaries are published; other
# architectures get no pdu and the worker disables workspace usage at startup.
FROM node:26-slim AS pdu
ARG TARGETARCH
RUN mkdir -p /out && if [ "$TARGETARCH" = "amd64" ] || [ -z "$TARGETARCH" ]; then \
    apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && \
    curl -fsSL --retry 3 https://github.com/markbang/parallel-disk-usage/releases/download/0.24.0-cohub.2/pdu-x86_64-unknown-linux-musl -o /out/pdu && \
    echo 'e20eee81a957dc2f573e2e5a8ecff23a415c4c4da327239463989414ee947430  /out/pdu' | sha256sum -c - && \
    chmod 755 /out/pdu; \
  fi

FROM node:26-slim AS runtime

ENV NODE_ENV=production
ENV NODE_OPTIONS=--max-old-space-size-percentage=70
# Checkpoint saves stat and copy files on NFS, where each call waits on the network; the default pool of 4 serializes them.
ENV UV_THREADPOOL_SIZE=64

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && \
  rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=builder /prod/worker ./
COPY --from=pdu /out/ /usr/local/bin/
COPY LICENSE NOTICE ./
COPY apps/worker/licenses/pdu-LICENSE ./licenses/pdu-LICENSE

USER node

CMD ["node", "dist/index.js"]
