#!/usr/bin/env bash
set -euo pipefail

MT5_DIR="/opt/mt5"
RUN_DIR="/run/ila"
SERVERS_DIR="/servers"
WINEPREFIX="/wine"
export WINEPREFIX
export WINEDEBUG="-all"
export DISPLAY=":99"

ILA_SERVER_URL="${ILA_SERVER_URL:-https://api.ilatrading.com}"
ILA_SERVER_URL="${ILA_SERVER_URL%/}"
MT5_SYMBOL="${MT5_SYMBOL:-EURUSD}"
MT5_PERIOD="${MT5_PERIOD:-M15}"
MT5_INSTALLER_URL="${MT5_INSTALLER_URL:-https://download.mql5.com/cdn/web/metaquotes.software.corp/mt5/mt5setup.exe}"

sanitize_ini() {
    printf '%s' "$1" | tr -d '\r\n'
}

fetch_with_token() {
    local url="$1"
    local dst="$2"
    local min_bytes="${3:-1024}"
    local tmp="${dst}.tmp"
    if ! curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 15 --max-time 60 \
        -H "Authorization: Bearer ${ILA_CONNECTOR_TOKEN}" \
        -H "User-Agent: ILA-MT5-Docker/1.0" \
        -o "$tmp" "$url"; then
        rm -f "$tmp"
        return 1
    fi
    local sz
    sz="$(stat -c%s "$tmp" 2>/dev/null || echo 0)"
    if [ "$sz" -lt "$min_bytes" ]; then
        rm -f "$tmp"
        return 1
    fi
    mv -f "$tmp" "$dst"
    return 0
}

if [ ! -w "$MT5_DIR" ]; then
    echo "[ila-mt5] ERROR: $MT5_DIR tidak bisa ditulisi oleh UID $(id -u). Gunakan Docker named volume (mt5_data:/opt/mt5) atau jalankan: chown -R 1001:1001 <folder-mt5>" >&2
    exit 1
fi

mkdir -p "$MT5_DIR/Config" "$MT5_DIR/MQL5/Experts" "$MT5_DIR/MQL5/Presets" "$MT5_DIR/Logs"

# Start headless virtual framebuffer early so first-run MT5 installer (self-hosted) also has DISPLAY=:99.
rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 1024x768x16 -nolisten tcp >/dev/null 2>&1 &
XVFB_PID=$!
BRIDGE_PID=""

cleanup() {
    [ -n "${BRIDGE_PID:-}" ] && kill "$BRIDGE_PID" 2>/dev/null || true
    [ -n "${XVFB_PID:-}" ] && kill "$XVFB_PID" 2>/dev/null || true
    rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# Seed portable MT5 binaries from read-only base mount (Managed VPS) if slot profile is empty.
if [ ! -f "$MT5_DIR/terminal64.exe" ] && [ -f "/opt/mt5-base/terminal64.exe" ]; then
    cp -a /opt/mt5-base/. "$MT5_DIR/"
fi

# Self-hosted first-run bootstrap: install portable MT5 binaries when /opt/mt5 is empty.
if [ ! -f "$MT5_DIR/terminal64.exe" ]; then
    echo "[ila-mt5] terminal64.exe belum ada di $MT5_DIR; mengunduh MetaTrader 5..."
    if ! curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 20 --max-time 180 \
        -H "User-Agent: ILA-MT5-Docker/1.0" \
        -o /tmp/mt5setup.exe "$MT5_INSTALLER_URL"; then
        echo "[ila-mt5] ERROR: gagal mengunduh installer MT5 dari $MT5_INSTALLER_URL" >&2
        exit 1
    fi
    wine /tmp/mt5setup.exe /auto >/tmp/mt5setup.log 2>&1 &
    INSTALL_DIR="$WINEPREFIX/drive_c/Program Files/MetaTrader 5"
    found_mt5=0
    for _ in $(seq 1 180); do
        if [ -f "$INSTALL_DIR/terminal64.exe" ]; then
            sleep 5
            found_mt5=1
            break
        fi
        sleep 1
    done
    wineserver -k 2>/dev/null || true
    sleep 2
    if [ "$found_mt5" -ne 1 ]; then
        echo "[ila-mt5] ERROR: instalasi MT5 timeout setelah 180 detik." >&2
        tail -n 30 /tmp/mt5setup.log 2>/dev/null || true
        exit 1
    fi
    cp -a "$INSTALL_DIR/." "$MT5_DIR/"
    rm -rf "$INSTALL_DIR" /tmp/mt5setup.exe /tmp/mt5setup.log
    echo "[ila-mt5] MetaTrader 5 berhasil dipasang ke $MT5_DIR."
fi

# Seed common.ini defaults if absent in portable profile.
if [ ! -f "$MT5_DIR/Config/common.ini" ] && [ -f "/opt/ila-defaults/common.ini" ]; then
    cp /opt/ila-defaults/common.ini "$MT5_DIR/Config/common.ini"
fi

# Sync read-only master servers.dat from shared host volume (Managed VPS or custom mount).
if [ -f "$SERVERS_DIR/servers.dat" ]; then
    cp -f "$SERVERS_DIR/servers.dat" "$MT5_DIR/Config/servers.dat"
fi

# Sync latest EA binary if mounted read-only from host (Managed VPS).
if [ -f "/opt/ila-ea/ILAConnector.ex5" ]; then
    cp -f "/opt/ila-ea/ILAConnector.ex5" "$MT5_DIR/MQL5/Experts/ILAConnector.ex5"
fi

# Copy preset file from RAM-only mount into MT5 portable Presets folder (Managed VPS).
if [ -f "$RUN_DIR/ila.set" ]; then
    cp -f "$RUN_DIR/ila.set" "$MT5_DIR/MQL5/Presets/ila.set"
    chmod 600 "$MT5_DIR/MQL5/Presets/ila.set"
elif [ -n "${ILA_CONNECTOR_TOKEN:-}" ]; then
    # Self-hosted mode: sync EA + optional servers.dat using connector token and render ila.set/startup.ini.
    if [ ! -f "/opt/ila-ea/ILAConnector.ex5" ]; then
        if fetch_with_token "${ILA_SERVER_URL}/api/v1/connectors/downloads/mt5-ea" "$MT5_DIR/MQL5/Experts/ILAConnector.ex5" 4096; then
            echo "[ila-mt5] ILAConnector.ex5 tersinkronisasi dari ${ILA_SERVER_URL}."
        elif [ ! -f "$MT5_DIR/MQL5/Experts/ILAConnector.ex5" ]; then
            echo "[ila-mt5] ERROR: gagal mengunduh ILAConnector.ex5. Periksa ILA_CONNECTOR_TOKEN dan status paket akun Anda." >&2
            exit 1
        else
            echo "[ila-mt5] WARN: gagal menyegarkan ILAConnector.ex5, memakai salinan lokal yang sudah ada."
        fi
    fi

    if [ ! -f "$SERVERS_DIR/servers.dat" ]; then
        if fetch_with_token "${ILA_SERVER_URL}/api/v1/connectors/downloads/servers-dat" "$MT5_DIR/Config/servers.dat" 512; then
            echo "[ila-mt5] servers.dat tersinkronisasi dari ${ILA_SERVER_URL}."
        fi
    fi

    CLEAN_TOKEN="$(sanitize_ini "$ILA_CONNECTOR_TOKEN")"
    CLEAN_URL="$(sanitize_ini "$ILA_SERVER_URL")"
    CLEAN_MAGIC="$(sanitize_ini "${ILA_MAGIC_NUMBER:-20260401}")"
    CLEAN_SYM="$(sanitize_ini "$MT5_SYMBOL")"
    CLEAN_PERIOD="$(sanitize_ini "$MT5_PERIOD")"

    printf 'InpConnectorToken=%s\r\nInpServerURL=%s\r\nInpMagicNumber=%s\r\nInpMaxJitterMs=300\r\nInpAllowCustomPrefixSuffix=true\r\nInpAutoLocalBridge=true\r\n' \
        "$CLEAN_TOKEN" "$CLEAN_URL" "$CLEAN_MAGIC" > "$MT5_DIR/MQL5/Presets/ila.set"
    chmod 600 "$MT5_DIR/MQL5/Presets/ila.set"

    if [ ! -f "$RUN_DIR/startup.ini" ] && [ -n "${MT5_LOGIN:-}" ] && [ -n "${MT5_PASSWORD:-}" ] && [ -n "${MT5_SERVER:-}" ]; then
        printf '[Common]\r\nLogin=%s\r\nPassword=%s\r\nServer=%s\r\nKeepPrivate=0\r\nNewsEnable=0\r\nCertInstall=0\r\n[StartUp]\r\nExpert=ILAConnector\r\nExpertParameters=ila.set\r\nSymbol=%s\r\nPeriod=%s\r\n' \
            "$(sanitize_ini "$MT5_LOGIN")" \
            "$(sanitize_ini "$MT5_PASSWORD")" \
            "$(sanitize_ini "$MT5_SERVER")" \
            "$CLEAN_SYM" \
            "$CLEAN_PERIOD" > "$RUN_DIR/startup.ini"
        chmod 600 "$RUN_DIR/startup.ini"
    fi
fi

# Start native Go HTTPS bridge pointing to Wine FILE_COMMON\rekavia_bridge.
COMMON_FILES_DIR="$WINEPREFIX/drive_c/users/ila/AppData/Roaming/MetaQuotes/Terminal/Common/Files/rekavia_bridge"
mkdir -p "$COMMON_FILES_DIR"
ILA_BRIDGE_DIR="$COMMON_FILES_DIR" \
ILA_ALLOWED_BASE_URLS="${ILA_ALLOWED_BASE_URLS:-$ILA_SERVER_URL}" \
    /usr/local/bin/ila-mt5-bridge &
BRIDGE_PID=$!

# Record current daily journal byte offset before terminal64 starts so watch_journal
# never mistakes stale lines from an earlier session on the same day for a fresh login.
TODAY_UTC="$(date -u +%Y%m%d)"
INITIAL_LOG_OFFSET=0
for cand in "$MT5_DIR/Logs/${TODAY_UTC}.log" "$MT5_DIR/logs/${TODAY_UTC}.log"; do
    if [ -f "$cand" ]; then
        INITIAL_LOG_OFFSET="$(stat -c%s "$cand" 2>/dev/null || echo 0)"
        break
    fi
done

# Watch MT5 journal log in background to emit structured status lines for ila-vps-agent
# and wipe startup.ini from RAM as soon as authorization completes.
watch_journal() {
    local today="$TODAY_UTC"
    local offset="$INITIAL_LOG_OFFSET"
    local attempts=0
    local wiped=0

    while [ "$attempts" -lt 90 ]; do
        attempts=$((attempts + 1))
        local logfile=""
        if [ -f "$MT5_DIR/Logs/${today}.log" ]; then
            logfile="$MT5_DIR/Logs/${today}.log"
        elif [ -f "$MT5_DIR/logs/${today}.log" ]; then
            logfile="$MT5_DIR/logs/${today}.log"
        fi
        if [ -n "$logfile" ]; then
            local cur_size
            cur_size="$(stat -c%s "$logfile" 2>/dev/null || echo 0)"
            if [ "$cur_size" -lt "$offset" ]; then
                offset=0
            fi
            if [ "$cur_size" -gt "$offset" ]; then
                # MT5 writes UTF-16LE logs; slice from even byte offset before converting to UTF-8.
                local start_byte=$((offset + 1))
                local text
                text="$(tail -c +"$start_byte" "$logfile" 2>/dev/null | iconv -f UTF-16LE -t UTF-8 2>/dev/null || tail -c +"$start_byte" "$logfile" 2>/dev/null || true)"
                if echo "$text" | grep -qiE "authorized on|login on .* through"; then
                    echo "[ILA-MT5-STATUS] CONNECTED"
                    if [ "$wiped" -eq 0 ] && [ -f "$RUN_DIR/startup.ini" ]; then
                        rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
                        wiped=1
                    fi
                    return 0
                fi
                if echo "$text" | grep -qiE "authorization failed|invalid account|common error|account disabled|invalid password"; then
                    echo "[ILA-MT5-STATUS] AUTH_FAILED"
                    rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
                    return 0
                fi
                if echo "$text" | grep -qiE "server .* not found|no connection|connection failed|invalid server"; then
                    if [ "$attempts" -ge 15 ]; then
                        echo "[ILA-MT5-STATUS] INVALID_SERVER"
                        rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
                        return 0
                    fi
                fi
            fi
        fi
        sleep 1
    done
    # Always wipe startup.ini after initial boot window so password never lingers in RAM.
    rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
}

watch_journal &

# Prune duplicate startup charts accumulated across restarts to keep MT5 RAM usage flat.
CHARTS_DIR="$MT5_DIR/Profiles/Charts/Default"
if [ -d "$CHARTS_DIR" ]; then
    chart_count="$(find "$CHARTS_DIR" -maxdepth 1 -name 'chart*.chr' 2>/dev/null | wc -l)"
    if [ "$chart_count" -gt 4 ]; then
        find "$CHARTS_DIR" -maxdepth 1 -name 'chart*.chr' | sort | tail -n +5 | xargs -r rm -f
    fi
fi

# Non-sensitive fallback startup config so ILAConnector is always re-attached on container restart
# even after RAM-only startup.ini (containing login credentials) has been wiped.
EA_STARTUP_INI="$MT5_DIR/Config/ea-startup.ini"
if [ -f "$MT5_DIR/MQL5/Presets/ila.set" ]; then
    printf '[StartUp]\r\nExpert=ILAConnector\r\nExpertParameters=ila.set\r\nSymbol=%s\r\nPeriod=%s\r\n' \
        "$(sanitize_ini "$MT5_SYMBOL")" "$(sanitize_ini "$MT5_PERIOD")" > "$EA_STARTUP_INI"
fi

# Clear cached LiveUpdate staging binaries so Wine terminal64 does not exit/restart-loop.
rm -rf "$WINEPREFIX/drive_c/users/ila/AppData/Roaming/MetaQuotes/Terminal"/*/liveupdate 2>/dev/null || true

MT5_ARGS=("/portable" "/skipupdate")
if [ -f "$RUN_DIR/startup.ini" ]; then
    MT5_ARGS+=("/config:Z:\\run\\ila\\startup.ini")
elif [ -f "$EA_STARTUP_INI" ]; then
    MT5_ARGS+=("/config:Z:\\opt\\mt5\\Config\\ea-startup.ini")
fi

echo "[ila-mt5] launching terminal64.exe ${MT5_ARGS[*]}"
exec wine "$MT5_DIR/terminal64.exe" "${MT5_ARGS[@]}"
