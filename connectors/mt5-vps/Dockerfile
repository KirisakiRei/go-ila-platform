# syntax=docker/dockerfile:1

FROM golang:1.23-alpine AS bridge-builder
WORKDIR /src
COPY bridge/go.mod bridge/main.go ./
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/ila-mt5-bridge .

FROM debian:bookworm-slim AS runtime
ENV DEBIAN_FRONTEND=noninteractive \
    PATH="/opt/wine-stable/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    WINEPREFIX=/wine \
    WINEARCH=win64 \
    WINEDEBUG=-all \
    WINEDLLOVERRIDES="mscoree,mshtml=" \
    DISPLAY=:99

# Pure 64-bit WineHQ 11 (no i386 multilib, no GUI/audio/GPU/printer recommends, no Mono/Gecko).
# Wine prefix (/wine) is initialized on first container boot (~3s) to avoid baking ~700MB duplicate DLLs.
RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        gnupg \
        xvfb \
        xdotool \
        procps \
        libc-bin \
        fonts-dejavu-core \
        libfreetype6 \
        libfontconfig1 \
        libgnutls30 \
        libx11-6 \
        libxext6 \
        libxrender1 \
        libxcursor1 \
        libxi6 \
        libxrandr2 \
        libxcomposite1 \
        libxfixes3 \
        libxinerama1 \
    && mkdir -pm755 /etc/apt/keyrings \
    && curl -fsSL https://dl.winehq.org/wine-builds/winehq.key -o /etc/apt/keyrings/winehq-archive.key \
    && curl -fsSL https://dl.winehq.org/wine-builds/debian/dists/bookworm/winehq-bookworm.sources -o /etc/apt/sources.list.d/winehq-bookworm.sources \
    && apt-get update -qq \
    && apt-get install -y --no-install-recommends wine-stable-amd64 \
    && (cd /tmp && apt-get download wine-stable && dpkg-deb -x wine-stable_*.deb / && rm -f wine-stable_*.deb) \
    && apt-get purge -y --auto-remove gnupg \
    && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/* /usr/share/locale/* /opt/wine-stable/share/man /tmp/* \
    && useradd -m -u 1001 -s /bin/bash ila \
    && mkdir -p /opt/mt5 /opt/mt5-base /opt/ila-defaults /opt/ila-ea /wine /run/ila /servers /tmp/.X11-unix \
    && chmod 1777 /tmp/.X11-unix \
    && chown -R ila:ila /opt/mt5 /opt/mt5-base /opt/ila-defaults /opt/ila-ea /wine /run/ila /servers

COPY --from=bridge-builder /out/ila-mt5-bridge /usr/local/bin/ila-mt5-bridge
COPY config/common.ini /opt/ila-defaults/common.ini
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
# Optional clean MetaQuotes terminal64.exe seed for self-hosted Docker Hub builds (ignored in git;
# Managed VPS overrides /opt/mt5-base with a read-only host bind mount).
COPY mt5-base* /opt/mt5-base/
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/ila-mt5-bridge

USER ila
WORKDIR /opt/mt5
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
