#!/usr/bin/env bash
set -euo pipefail

MT5_DIR="/opt/mt5"
RUN_DIR="/run/ila"
SERVERS_DIR="/servers"
WINEPREFIX="/wine"
export WINEPREFIX
export WINEDEBUG="-all"
export WINEDLLOVERRIDES="${WINEDLLOVERRIDES:-mscoree,mshtml=}"
export DISPLAY=":99"

ILA_SERVER_URL="${ILA_SERVER_URL:-https://api.ilatrading.com}"
ILA_SERVER_URL="${ILA_SERVER_URL%/}"
USER_SPECIFIED_SYMBOL=0
if [ -n "${MT5_SYMBOL:-}" ]; then
    USER_SPECIFIED_SYMBOL=1
fi
MT5_SYMBOL="${MT5_SYMBOL:-EURUSD}"
MT5_PERIOD="${MT5_PERIOD:-M15}"
SELF_HOSTED_MODE=0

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

# Detect a valid broker symbol from Bases/<Server>/{history,ticks} or active profile charts
# so Cent/Micro/Raw suffix accounts (EURUSDc, XAUUSDc, EURUSDm, etc.) work without manual MT5_SYMBOL.
detect_broker_symbol() {
    local want_server="${1:-}"
    local exclude_upper
    exclude_upper="$(printf '%s' "${2:-}" | tr '[:lower:]' '[:upper:]')"
    local syms=""
    local base_dir

    for base_dir in "$MT5_DIR/Bases" "$MT5_DIR/bases"; do
        [ -d "$base_dir" ] || continue
        local srv_dir
        for srv_dir in "$base_dir"/*; do
            [ -d "$srv_dir" ] || continue
            if [ -n "$want_server" ]; then
                local bname
                bname="$(basename "$srv_dir")"
                if [ "$(printf '%s' "$bname" | tr '[:lower:]' '[:upper:]')" != "$(printf '%s' "$want_server" | tr '[:lower:]' '[:upper:]')" ]; then
                    continue
                fi
            fi
            local sub
            for sub in history ticks; do
                [ -d "$srv_dir/$sub" ] || continue
                local d
                for d in "$srv_dir/$sub"/*; do
                    [ -d "$d" ] || continue
                    local s
                    s="$(basename "$d")"
                    [ "${#s}" -ge 3 ] && [ "${#s}" -le 24 ] || continue
                    syms="${syms}${s}"$'\n'
                done
            done
        done
    done

    local cdir
    for cdir in "$MT5_DIR/MQL5/Profiles/Charts/Default" "$MT5_DIR/Profiles/Charts/Default"; do
        [ -d "$cdir" ] || continue
        local chr
        for chr in "$cdir"/*.chr; do
            [ -f "$chr" ] || continue
            local s
            s="$(iconv -f UTF-16LE -t UTF-8 "$chr" 2>/dev/null | tr -d '\r' | grep -i '^symbol=' | head -n 1 | cut -d= -f2- || true)"
            [ "${#s}" -ge 3 ] && [ "${#s}" -le 24 ] || continue
            syms="${syms}${s}"$'\n'
        done
    done

    [ -n "$syms" ] || return 1

    local uniq_syms
    uniq_syms="$(printf '%s' "$syms" | sort -u)"
    local filtered=""
    local line
    while IFS= read -r line; do
        [ -n "$line" ] || continue
        if [ -n "$exclude_upper" ] && [ "$(printf '%s' "$line" | tr '[:lower:]' '[:upper:]')" = "$exclude_upper" ]; then
            continue
        fi
        filtered="${filtered}${line}"$'\n'
    done <<< "$uniq_syms"

    [ -n "$filtered" ] || return 1

    local pref
    for pref in EURUSD XAUUSD GBPUSD USDJPY BTCUSD; do
        local match
        match="$(printf '%s' "$filtered" | grep -i "^${pref}" | head -n 1 || true)"
        if [ -n "$match" ]; then
            printf '%s' "$match"
            return 0
        fi
    done

    printf '%s' "$filtered" | head -n 1
    return 0
}

if [ ! -w "$MT5_DIR" ]; then
    echo "[ila-mt5] ERROR: $MT5_DIR tidak bisa ditulisi oleh UID $(id -u). Gunakan Docker named volume (mt5_data:/opt/mt5) atau jalankan: chown -R 1001:1001 <folder-mt5>" >&2
    exit 1
fi

mkdir -p "$MT5_DIR/Config" "$MT5_DIR/MQL5/Experts" "$MT5_DIR/MQL5/Presets" "$MT5_DIR/Logs"

# Start headless virtual framebuffer early (minimal 16-bit depth to save RAM).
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

# Initialize minimal 64-bit Wine prefix once per container (~3s, avoids baking ~700MB duplicate DLLs in image).
if [ ! -f "$WINEPREFIX/system.reg" ]; then
    echo "[ila-mt5] initializing Wine prefix (Win10)..."
    wineboot --init >/dev/null 2>&1 || true
    wine reg add "HKEY_CURRENT_USER\\Software\\Wine" /v Version /t REG_SZ /d win10 /f >/dev/null 2>&1 || true
    wineserver -w >/dev/null 2>&1 || true
fi

# Seed portable MT5 binary from /opt/mt5-base (bundled in self-hosted image or mounted read-only on Managed VPS).
if [ ! -f "$MT5_DIR/terminal64.exe" ] && [ -f "/opt/mt5-base/terminal64.exe" ]; then
    cp -a /opt/mt5-base/. "$MT5_DIR/"
fi

if [ ! -f "$MT5_DIR/terminal64.exe" ]; then
    echo "[ila-mt5] ERROR: terminal64.exe tidak ditemukan di $MT5_DIR maupun /opt/mt5-base." >&2
    exit 1
fi

# Seed common.ini defaults if absent in portable profile.
if [ ! -f "$MT5_DIR/Config/common.ini" ] && [ -f "/opt/ila-defaults/common.ini" ]; then
    cp /opt/ila-defaults/common.ini "$MT5_DIR/Config/common.ini"
fi

# Sync read-only master servers.dat from shared host volume only when slot has no
# servers.dat yet or the host master is newer (never overwrite freshly auto-discovered servers).
if [ -f "$SERVERS_DIR/servers.dat" ]; then
    if [ ! -f "$MT5_DIR/Config/servers.dat" ] || [ "$SERVERS_DIR/servers.dat" -nt "$MT5_DIR/Config/servers.dat" ]; then
        cp -f "$SERVERS_DIR/servers.dat" "$MT5_DIR/Config/servers.dat"
    fi
fi

# Sync latest EA binary if mounted read-only from host (Managed VPS).
if [ -f "/opt/ila-ea/ILAConnector.ex5" ]; then
    cp -f "/opt/ila-ea/ILAConnector.ex5" "$MT5_DIR/MQL5/Experts/ILAConnector.ex5"
fi

# Reuse previously auto-detected broker symbol (e.g. EURUSDc / XAUUSDc) when MT5_SYMBOL is not manually pinned.
DETECTED_SYM_FILE="$MT5_DIR/Config/detected-symbol.txt"
if [ "$USER_SPECIFIED_SYMBOL" -eq 0 ]; then
    if [ -f "$DETECTED_SYM_FILE" ]; then
        saved_sym="$(sanitize_ini "$(cat "$DETECTED_SYM_FILE" 2>/dev/null || true)")"
        if [ -n "$saved_sym" ]; then
            MT5_SYMBOL="$saved_sym"
        fi
    elif auto_sym="$(detect_broker_symbol "${MT5_SERVER:-}" "")" && [ -n "$auto_sym" ]; then
        MT5_SYMBOL="$auto_sym"
    fi
fi

# Copy preset file from RAM-only mount into MT5 portable Presets folder (Managed VPS).
if [ -f "$RUN_DIR/ila.set" ]; then
    cp -f "$RUN_DIR/ila.set" "$MT5_DIR/MQL5/Presets/ila.set"
    chmod 600 "$MT5_DIR/MQL5/Presets/ila.set"
elif [ -n "${ILA_CONNECTOR_TOKEN:-}" ]; then
    SELF_HOSTED_MODE=1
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
read_ini_server() {
    local f="$1"
    [ -f "$f" ] || return 0
    tr -d '\r' < "$f" 2>/dev/null | grep -i '^Server=' | head -n 1 | cut -d= -f2- || true
}

TARGET_SERVER="$(sanitize_ini "${MT5_SERVER:-}")"
if [ -z "$TARGET_SERVER" ] && [ -f "$RUN_DIR/startup.ini" ]; then
    TARGET_SERVER="$(sanitize_ini "$(read_ini_server "$RUN_DIR/startup.ini")")"
fi

DISCOVERED_SERVERS_FILE="$MT5_DIR/Config/discovered-servers.txt"
server_already_discovered() {
    local srv="$1"
    [ -n "$srv" ] && [ -f "$DISCOVERED_SERVERS_FILE" ] || return 1
    grep -Fixq "$srv" "$DISCOVERED_SERVERS_FILE" 2>/dev/null
}

record_discovered_server() {
    local srv="$1"
    [ -n "$srv" ] || return 0
    if ! server_already_discovered "$srv"; then
        printf '%s\n' "$srv" >> "$DISCOVERED_SERVERS_FILE" 2>/dev/null || true
    fi
}

# Auto-discover broker server entries into Config/servers.dat via MT5's native
# "Find your company" dialog under Xvfb :99 so new prop-firm/broker server names
# connect automatically on first spawn without manual servers.dat uploads.
run_find_company_once() {
    local query="$1"
    local before_sz after_sz mt5_pid i
    # Keep Config/servers.dat and Config/common.ini intact while clearing
    # wizard-suppressing state so MT5 opens "Select a company to open an account with".
    rm -f "$MT5_DIR/Config/terminal.ini" "$MT5_DIR/Config/accounts.dat"
    wine "$MT5_DIR/terminal64.exe" /portable /skipupdate >/dev/null 2>&1 &
    mt5_pid=$!

    for i in $(seq 1 30); do
        if xdotool search --onlyvisible --name "MetaTrader 5" >/dev/null 2>&1; then
            break
        fi
        sleep 1
    done
    # Wait for MT5 to finish creating initial Config/servers.dat before measuring baseline size.
    for i in $(seq 1 15); do
        if [ -f "$MT5_DIR/Config/servers.dat" ] && [ "$(stat -c%s "$MT5_DIR/Config/servers.dat" 2>/dev/null || echo 0)" -gt 0 ]; then
            break
        fi
        sleep 1
    done
    sleep 6

    before_sz="$(stat -c%s "$MT5_DIR/Config/servers.dat" 2>/dev/null || echo 0)"
    # Fixed coordinates on our 1024x768 Xvfb :99 framebuffer:
    # (430,231) search input, (780,232) "Find your company", (716,637) "Next >", (795,637) "Cancel".
    xdotool mousemove 430 231 click 1 >/dev/null 2>&1 || true
    sleep 0.3
    xdotool key ctrl+a BackSpace >/dev/null 2>&1 || true
    sleep 0.2
    xdotool type --delay 25 "$query" >/dev/null 2>&1 || true
    sleep 0.3
    xdotool mousemove 780 232 click 1 >/dev/null 2>&1 || true
    sleep 6
    xdotool mousemove 716 637 click 1 >/dev/null 2>&1 || true
    sleep 4
    xdotool mousemove 795 637 click 1 >/dev/null 2>&1 || true
    sleep 1
    xdotool key alt+F4 >/dev/null 2>&1 || true

    for i in $(seq 1 15); do
        if ! kill -0 "$mt5_pid" 2>/dev/null; then
            break
        fi
        sleep 1
    done
    kill -TERM "$mt5_pid" 2>/dev/null || true
    wineserver -w >/dev/null 2>&1 || wineserver -k >/dev/null 2>&1 || true

    after_sz="$(stat -c%s "$MT5_DIR/Config/servers.dat" 2>/dev/null || echo 0)"
    if [ "$after_sz" -gt "$before_sz" ]; then
        echo "[ila-mt5] auto-discovery '${query}' berhasil memperbarui servers.dat (+$((after_sz - before_sz)) bytes)."
        return 0
    fi
    return 1
}

discover_broker_server() {
    local srv="$1"
    [ -n "$srv" ] || return 0
    command -v xdotool >/dev/null 2>&1 || return 0
    if server_already_discovered "$srv"; then
        return 0
    fi

    echo "[ila-mt5] memeriksa & mencari profil server '${srv}' melalui Find your company..."
    local discovered=0
    if run_find_company_once "$srv"; then
        discovered=1
    else
        local prefix="${srv%%-*}"
        if [ -n "$prefix" ] && [ "$prefix" != "$srv" ] && [ "${#prefix}" -ge 3 ]; then
            echo "[ila-mt5] mencoba pencarian lanjutan dengan awalan perusahaan '${prefix}'..."
            if run_find_company_once "$prefix"; then
                discovered=1
            fi
        fi
    fi

    if [ "$discovered" -eq 0 ]; then
        echo "[ila-mt5] auto-discovery belum menambahkan entri baru ke servers.dat untuk '${srv}'; melanjutkan uji koneksi langsung."
    fi
}

HAS_STARTUP_INI=0
if [ -f "$RUN_DIR/startup.ini" ]; then
    HAS_STARTUP_INI=1
    if [ -n "$TARGET_SERVER" ] && ! server_already_discovered "$TARGET_SERVER"; then
        discover_broker_server "$TARGET_SERVER" || true
    fi
fi

TODAY_UTC="$(date -u +%Y%m%d)"
INITIAL_LOG_OFFSET=0
for cand in "$MT5_DIR/Logs/${TODAY_UTC}.log" "$MT5_DIR/logs/${TODAY_UTC}.log"; do
    if [ -f "$cand" ]; then
        INITIAL_LOG_OFFSET="$(stat -c%s "$cand" 2>/dev/null || echo 0)"
        break
    fi
done

EA_STARTUP_INI="$MT5_DIR/Config/ea-startup.ini"
write_ea_startup_ini() {
    local sym="$1"
    if [ -f "$MT5_DIR/MQL5/Presets/ila.set" ]; then
        printf '[StartUp]\r\nExpert=ILAConnector\r\nExpertParameters=ila.set\r\nSymbol=%s\r\nPeriod=%s\r\n' \
            "$(sanitize_ini "$sym")" "$(sanitize_ini "$MT5_PERIOD")" > "$EA_STARTUP_INI"
    fi
}

# Watch MT5 journal log in background to emit structured status lines for ila-vps-agent,
# wipe startup.ini from RAM once authorized, and auto-heal broker suffix symbols in self-hosted mode.
watch_journal() {
    local today="$TODAY_UTC"
    local offset="$INITIAL_LOG_OFFSET"
    local attempts=0
    local wiped=0
    local saw_network=0

    while [ "$attempts" -lt 105 ]; do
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
                if echo "$text" | grep -qiE "(^|[[:space:]])Network[[:space:]]"; then
                    saw_network=1
                fi
                if echo "$text" | grep -qiE "authorized on|login on .* through"; then
                    record_discovered_server "$TARGET_SERVER"
                    echo "[ILA-MT5-STATUS] CONNECTED"
                    if [ "$wiped" -eq 0 ] && [ -f "$RUN_DIR/startup.ini" ]; then
                        rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
                        wiped=1
                    fi
                    # Self-hosted auto symbol self-heal (Cent/Micro/Raw suffix accounts):
                    # If EA did not initialize on default symbol (e.g. EURUSD missing on Cent),
                    # detect an active broker symbol, persist it, and trigger one clean reload.
                    if [ "$SELF_HOSTED_MODE" -eq 1 ] && [ "$USER_SPECIFIED_SYMBOL" -eq 0 ] && [ ! -f "$RUN_DIR/symbol-healed" ]; then
                        sleep 10
                        local ea_ok=0
                        local mql_log=""
                        if [ -f "$MT5_DIR/MQL5/Logs/${today}.log" ]; then
                            mql_log="$MT5_DIR/MQL5/Logs/${today}.log"
                        elif [ -f "$MT5_DIR/MQL5/logs/${today}.log" ]; then
                            mql_log="$MT5_DIR/MQL5/logs/${today}.log"
                        fi
                        if [ -n "$mql_log" ]; then
                            if iconv -f UTF-16LE -t UTF-8 "$mql_log" 2>/dev/null | grep -qiE "ILAConnector"; then
                                ea_ok=1
                            fi
                        fi
                        if [ "$ea_ok" -eq 0 ]; then
                            local healed_sym=""
                            healed_sym="$(detect_broker_symbol "${MT5_SERVER:-}" "$MT5_SYMBOL" || true)"
                            if [ -n "$healed_sym" ] && [ "$(printf '%s' "$healed_sym" | tr '[:lower:]' '[:upper:]')" != "$(printf '%s' "$MT5_SYMBOL" | tr '[:lower:]' '[:upper:]')" ]; then
                                echo "[ila-mt5] simbol ${MT5_SYMBOL} tidak tersedia di broker; otomatis beralih ke ${healed_sym}."
                                printf '%s\n' "$healed_sym" > "$DETECTED_SYM_FILE"
                                write_ea_startup_ini "$healed_sym"
                                touch "$RUN_DIR/symbol-healed"
                                pkill -TERM -f terminal64.exe 2>/dev/null || wineserver -k 2>/dev/null || true
                            fi
                        fi
                    fi
                    return 0
                fi
                if echo "$text" | grep -qiE "authorization failed|authorization on .* failed|invalid account|common error|account disabled|invalid password"; then
                    echo "[ILA-MT5-STATUS] AUTH_FAILED"
                    rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
                    return 0
                fi
                if echo "$text" | grep -qiE "server .* not found|no access points|no connection|connection failed|invalid server"; then
                    if [ "$attempts" -ge 15 ]; then
                        echo "[ILA-MT5-STATUS] INVALID_SERVER"
                        rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
                        return 0
                    fi
                fi
            fi
        fi
        # When Server= in startup.ini is absent from Config/servers.dat, MT5 logs zero
        # Network lines and sits offline silently. Wait 75s (MT5 flushes low-volume journal
        # lines to disk on a ~60-65s timer) before failing fast with INVALID_SERVER.
        if [ "$HAS_STARTUP_INI" -eq 1 ] && [ "$attempts" -ge 75 ] && [ "$saw_network" -eq 0 ]; then
            echo "[ila-mt5] tidak ada aktivitas koneksi broker setelah 75 detik; server '${TARGET_SERVER}' kemungkinan tidak terdaftar di servers.dat."
            echo "[ILA-MT5-STATUS] INVALID_SERVER"
            rm -f "$RUN_DIR/startup.ini" 2>/dev/null || true
            return 0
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
write_ea_startup_ini "$MT5_SYMBOL"

# Clear cached LiveUpdate staging binaries so Wine terminal64 does not exit/restart-loop.
rm -rf "$WINEPREFIX/drive_c/users/ila/AppData/Roaming/MetaQuotes/Terminal"/*/liveupdate 2>/dev/null || true

MT5_ARGS=("/portable" "/skipupdate")
if [ -f "$RUN_DIR/startup.ini" ]; then
    MT5_ARGS+=("/config:Z:\\run\\ila\\startup.ini")
elif [ -f "$EA_STARTUP_INI" ]; then
    MT5_ARGS+=("/config:Z:\\opt\\mt5\\Config\\ea-startup.ini")
fi

echo "[ila-mt5] launching terminal64.exe ${MT5_ARGS[*]}"
if [ "$SELF_HOSTED_MODE" -eq 1 ]; then
    wine "$MT5_DIR/terminal64.exe" "${MT5_ARGS[@]}" || true
    # If watch_journal performed a one-time symbol self-heal, immediately relaunch with healed ea-startup.ini.
    if [ -f "$RUN_DIR/symbol-healed" ] && [ -f "$EA_STARTUP_INI" ]; then
        echo "[ila-mt5] memuat ulang terminal64.exe dengan simbol broker terdeteksi..."
        sleep 2
        exec wine "$MT5_DIR/terminal64.exe" "/portable" "/skipupdate" "/config:Z:\\opt\\mt5\\Config\\ea-startup.ini"
    fi
    exit 0
fi

exec wine "$MT5_DIR/terminal64.exe" "${MT5_ARGS[@]}"
