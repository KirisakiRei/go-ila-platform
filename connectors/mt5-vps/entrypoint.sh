#!/usr/bin/env bash
set -euo pipefail

MT5_DIR="/opt/mt5"
RUN_DIR="/run/ila"
SERVERS_DIR="/servers"
WINEPREFIX="/wine"
export WINEPREFIX
export WINEDEBUG="-all"
export DISPLAY=":99"

mkdir -p "$MT5_DIR/Config" "$MT5_DIR/MQL5/Experts" "$MT5_DIR/MQL5/Presets" "$MT5_DIR/Logs"

# Seed portable MT5 binaries from read-only base mount if slot profile is empty.
if [ ! -f "$MT5_DIR/terminal64.exe" ] && [ -f "/opt/mt5-base/terminal64.exe" ]; then
    cp -a /opt/mt5-base/. "$MT5_DIR/"
fi

# Seed common.ini defaults if absent in portable profile.
if [ ! -f "$MT5_DIR/Config/common.ini" ] && [ -f "/opt/ila-defaults/common.ini" ]; then
    cp /opt/ila-defaults/common.ini "$MT5_DIR/Config/common.ini"
fi

# Sync read-only master servers.dat from shared host volume.
if [ -f "$SERVERS_DIR/servers.dat" ]; then
    cp -f "$SERVERS_DIR/servers.dat" "$MT5_DIR/Config/servers.dat"
fi

# Sync latest EA binary if mounted read-only from host, else use bundled copy.
if [ -f "/opt/ila-ea/ILAConnector.ex5" ]; then
    cp -f "/opt/ila-ea/ILAConnector.ex5" "$MT5_DIR/MQL5/Experts/ILAConnector.ex5"
fi

# Copy preset file from RAM-only mount into MT5 portable Presets folder.
if [ -f "$RUN_DIR/ila.set" ]; then
    cp -f "$RUN_DIR/ila.set" "$MT5_DIR/MQL5/Presets/ila.set"
    chmod 600 "$MT5_DIR/MQL5/Presets/ila.set"
fi

# Start headless virtual framebuffer (minimal 16-bit depth to save RAM).
rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 1024x768x16 -nolisten tcp >/dev/null 2>&1 &
XVFB_PID=$!

# Start native Go HTTPS bridge pointing to Wine FILE_COMMON\rekavia_bridge.
COMMON_FILES_DIR="$WINEPREFIX/drive_c/users/ila/AppData/Roaming/MetaQuotes/Terminal/Common/Files/rekavia_bridge"
mkdir -p "$COMMON_FILES_DIR"
ILA_BRIDGE_DIR="$COMMON_FILES_DIR" \
ILA_ALLOWED_BASE_URLS="${ILA_ALLOWED_BASE_URLS:-https://api.ilatrading.com}" \
    /usr/local/bin/ila-mt5-bridge &
BRIDGE_PID=$!

cleanup() {
    kill "$BRIDGE_PID" "$XVFB_PID" 2>/dev/null || true
    rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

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
    printf '[StartUp]\r\nExpert=ILAConnector\r\nExpertParameters=ila.set\r\nSymbol=EURUSD\r\nPeriod=M15\r\n' > "$EA_STARTUP_INI"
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
