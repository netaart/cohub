# syntax=docker/dockerfile:1.7

ARG GO_VERSION=1.27.5

FROM golang:${GO_VERSION}-trixie AS builder

WORKDIR /app

COPY go.mod go.sum* ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY . .
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o /out/cohub-sandbox .

# Pinned so unchanged layers keep their digests across releases; bump deliberately.
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS base

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ENV DEBIAN_FRONTEND=noninteractive
ENV WORKSPACE_DIR=/workspace
ENV PLATFORM_AGENTS_DIR=/configs/platform/.agents

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
    tini \
    curl git wget ca-certificates openssh-client gnupg \
    iputils-ping iproute2 bind9-dnsutils \
    file unzip zip \
    python3 python3-pip python3-venv python3-dev python3-numpy \
    ffmpeg imagemagick libimage-exiftool-perl \
    xvfb xauth at-spi2-core dbus-daemon \
    libgl1 libegl1 libopengl0 \
    vim tree tmux htop xz-utils less \
    build-essential cmake ninja-build pkg-config \
    strace lsof \
    fonts-noto-cjk fonts-noto-color-emoji fonts-freefont-ttf fonts-dejavu \
    bash procps \
    libxcb-shm0 libx11-xcb1 libx11-6 libxcb1 libxext6 libxrandr2 \
    libxcomposite1 libxcursor1 libxdamage1 libxfixes3 libxi6 \
    libgtk-3-0t64 libpangocairo-1.0-0 libpango-1.0-0 libatk1.0-0t64 \
    libcairo-gobject2 libcairo2 libgdk-pixbuf-2.0-0 libxrender1 \
    libasound2t64 libfreetype6 libfontconfig1 libdbus-1-3 libnss3 \
    libnspr4 libatk-bridge2.0-0t64 libdrm2 libxkbcommon0 libatspi2.0-0t64 \
    libcups2t64 libxshmfence1 libgbm1 libsm6 libxt6t64 \
    libgl1-mesa-dri mesa-utils \
    libvulkan1 mesa-vulkan-drivers vulkan-tools \
    libsdl2-dev libgl-dev libegl-dev \
    && ln -sf /usr/bin/python3 /usr/bin/python

ARG BLENDER_VERSION=5.3.1
ARG BLENDER_SHA256=32949925325bb85ee4273ea4c05841aa7abad81c5549c1543409f6824bc182fe
RUN --mount=type=bind,source=scripts/fetch-verified.sh,target=/run/fetch-verified.sh \
    set -eux; \
    bash /run/fetch-verified.sh "https://download.blender.org/release/Blender${BLENDER_VERSION%.*}/blender-${BLENDER_VERSION}-linux-x64.tar.xz" "$BLENDER_SHA256" /tmp/blender.tar.xz; \
    mkdir /opt/blender; \
    tar -xJf /tmp/blender.tar.xz --no-same-owner --strip-components=1 -C /opt/blender; \
    rm /tmp/blender.tar.xz; \
    rm -r /opt/blender/*/scripts/addons_core/cycles/lib; \
    find /opt/blender \( -name 'libpython*.a' -o -name 'libOpenImageDenoise_device_cuda.so*' \
      -o -name 'libOpenImageDenoise_device_hip.so*' -o -name 'libOpenImageDenoise_device_sycl.so*' \) -delete; \
    ln -s /opt/blender/blender /usr/local/bin/blender

ARG GODOT_VERSION=4.8
ARG GODOT_SHA512=3b56f9fe8f0ea24c9af9ed820d6f7897664aef4aa0fba5fa8cfc2ed6022782bba1a7a1ca69b940e680b0e942b3e154c651db1609c9eb9c96f31f2fad8352193b
RUN --mount=type=bind,source=scripts/fetch-verified.sh,target=/run/fetch-verified.sh \
    set -eux; \
    archive="Godot_v${GODOT_VERSION}-stable_linux.x86_64.zip"; \
    bash /run/fetch-verified.sh "https://github.com/godotengine/godot-builds/releases/download/${GODOT_VERSION}-stable/$archive" "$GODOT_SHA512" "/tmp/$archive"; \
    unzip -q "/tmp/$archive" -d /opt/godot; \
    rm "/tmp/$archive"; \
    ln -s "/opt/godot/Godot_v${GODOT_VERSION}-stable_linux.x86_64" /usr/local/bin/godot

ARG GO_VERSION
ARG GO_SHA256=174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91
RUN --mount=type=bind,source=scripts/fetch-verified.sh,target=/run/fetch-verified.sh \
    set -eux; \
    bash /run/fetch-verified.sh "https://go.dev/dl/go${GO_VERSION}.linux-amd64.tar.gz" "$GO_SHA256" /tmp/go.tar.gz; \
    tar -xzf /tmp/go.tar.gz -C /usr/local; \
    rm /tmp/go.tar.gz

ARG CHROME_VERSION=159.0.8154.59
RUN set -eux; \
    curl -fsSL --retry 3 "https://storage.googleapis.com/chrome-for-testing-public/${CHROME_VERSION}/linux64/chrome-linux64.zip" -o /tmp/chrome-linux64.zip; \
    unzip -q /tmp/chrome-linux64.zip -d /opt/chrome-for-testing; \
    rm /tmp/chrome-linux64.zip; \
    ln -s /opt/chrome-for-testing/chrome-linux64/chrome /usr/local/bin/google-chrome; \
    google-chrome --version

ARG FD_VERSION=10.5.2
ARG RIPGREP_VERSION=16.0.0
ARG RIPGREP_SHA256=54268ab4643c00a290a29b0086066d64b3f56236dd805ec64629a86f9bd29fd0
ARG JQ_VERSION=1.8.2
ARG JQ_SHA256=b1c22172dd303f3be49e935aa56aa48a8b7a46e0bc838b4997d3bb451495870f
RUN --mount=type=bind,source=scripts/fetch-verified.sh,target=/run/fetch-verified.sh \
    set -eux; \
    curl -fsSL --retry 3 "https://github.com/sharkdp/fd/releases/download/v${FD_VERSION}/fd-v${FD_VERSION}-x86_64-unknown-linux-gnu.tar.gz" \
      | tar -xz --wildcards --no-same-owner -C /usr/local/bin --strip-components=1 '*/fd'; \
    bash /run/fetch-verified.sh "https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/ripgrep-${RIPGREP_VERSION}-x86_64-unknown-linux-musl.tar.gz" "$RIPGREP_SHA256" /tmp/rg.tar.gz; \
    tar -xzf /tmp/rg.tar.gz --wildcards --no-same-owner -C /usr/local/bin --strip-components=1 '*/rg'; \
    rm /tmp/rg.tar.gz; \
    bash /run/fetch-verified.sh "https://github.com/jqlang/jq/releases/download/jq-${JQ_VERSION}/jq-linux-amd64" "$JQ_SHA256" /usr/local/bin/jq; \
    chmod 0755 /usr/local/bin/fd /usr/local/bin/rg /usr/local/bin/jq

ENV HOME=/home/node
ENV BUN_INSTALL=/home/node/.bun
ENV NPM_CONFIG_PREFIX=/home/node/.npm-global
ENV PIP_USER=true
ENV PATH="/usr/local/go/bin:/home/node/.bun/bin:${NPM_CONFIG_PREFIX}/bin:/home/node/.local/bin:/home/node/go/bin:/home/node/.pnpm-global/bin:${PATH}"

# Avoid a recursive chown layer duplicating installed tooling.
USER node

RUN mkdir -p /home/node/.npm-global /home/node/.local /home/node/go/bin /home/node/.pnpm-global/bin

ARG BUN_VERSION=1.4.5
RUN curl -fsSL https://bun.sh/install | bash -s "bun-v${BUN_VERSION}"

ARG PNPM_VERSION=12.29.0
RUN --mount=type=cache,target=/home/node/.npm,uid=1000,gid=1000,sharing=locked \
    npm install -g pnpm@${PNPM_VERSION}

# Bump this token to re-resolve npm latest on manual rebuilds.
ARG COHUB_CLI_REFRESH=0
RUN --mount=type=cache,target=/home/node/.npm,uid=1000,gid=1000,sharing=locked \
    echo "cohub-cli refresh token: ${COHUB_CLI_REFRESH}" \
 && npm install -g typescript tsx @neta-art/cohub-cli@latest

USER root

WORKDIR /app

RUN install -d -o node -g node "$WORKSPACE_DIR"

USER node

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/opt/cohub/internal/cohub-sandbox"]

FROM base AS game
COPY LICENSE NOTICE /opt/cohub/
COPY --from=builder /out/cohub-sandbox /opt/cohub/internal/cohub-sandbox

FROM base AS runtime
COPY LICENSE NOTICE /opt/cohub/
COPY --from=builder /out/cohub-sandbox /opt/cohub/internal/cohub-sandbox
