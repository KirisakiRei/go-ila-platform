# syntax=docker/dockerfile:1

FROM golang:1.23-alpine AS bridge-builder
WORKDIR /src
COPY bridge/go.mod bridge/main.go ./
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/ila-mt5-bridge .

FROM debian:bookworm-slim AS runtime
ENV DEBIAN_FRONTEND=noninteractive \
    WINEPREFIX=/wine \
    WINEARCH=win64 \
    WINEDEBUG=-all \
    DISPLAY=:99

RUN dpkg --add-architecture i386 \
    && apt-get update -qq \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        gnupg \
        xvfb \
        procps \
        libc-bin \
        fonts-dejavu-core \
    && mkdir -pm755 /etc/apt/keyrings \
    && curl -fsSL https://dl.winehq.org/wine-builds/winehq.key -o /etc/apt/keyrings/winehq-archive.key \
    && curl -fsSL https://dl.winehq.org/wine-builds/debian/dists/bookworm/winehq-bookworm.sources -o /etc/apt/sources.list.d/winehq-bookworm.sources \
    && apt-get update -qq \
    && apt-get install -y --install-recommends winehq-stable \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 1001 -s /bin/bash ila \
    && mkdir -p /opt/mt5 /opt/ila-defaults /opt/ila-ea /wine /run/ila /servers /tmp/.X11-unix \
    && chmod 1777 /tmp/.X11-unix \
    && chown -R ila:ila /opt/mt5 /opt/ila-defaults /opt/ila-ea /wine /run/ila /servers

COPY --from=bridge-builder /out/ila-mt5-bridge /usr/local/bin/ila-mt5-bridge
COPY config/common.ini /opt/ila-defaults/common.ini
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/ila-mt5-bridge

# Pre-initialize clean 64-bit Wine prefix (Windows 10) as non-root user so startup is fast.
USER ila
RUN wineboot --init \
    && wine reg add "HKEY_CURRENT_USER\\Software\\Wine" /v Version /t REG_SZ /d win10 /f \
    && wineserver -w || true

WORKDIR /opt/mt5
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
