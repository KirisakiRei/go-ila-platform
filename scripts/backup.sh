#!/usr/bin/env bash
# Backup harian PostgreSQL ILA (00:00 WIB) + offsite terenkripsi age ke VPS 2.
#
# MASTER_KEY dan private key age sengaja TIDAK pernah disimpan di VPS ini.
# Simpan keduanya terpisah secara offline agar backup dapat didekripsi dan
# kredensial broker tetap terbaca saat pemulihan darurat.
set -euo pipefail

: "${DB_DSN:?DB_DSN wajib diisi}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/ila}"
DAILY_KEEP="${DAILY_KEEP:-7}"
WEEKLY_KEEP="${WEEKLY_KEEP:-4}"
REMOTE_DIR="${REMOTE_DIR:-}"

# Konfigurasi offsite terenkripsi ke VPS 2 (append-only).
BACKUP_AGE_PUBLIC_KEY="${BACKUP_AGE_PUBLIC_KEY:-}"
BACKUP_VPS2_HOST="${BACKUP_VPS2_HOST:-}"
BACKUP_VPS2_USER="${BACKUP_VPS2_USER:-ubuntu}"
BACKUP_SSH_KEY="${BACKUP_SSH_KEY:-/run/secrets/backup-ssh/id_ed25519}"
BACKUP_SSH_KNOWN_HOSTS="${BACKUP_SSH_KNOWN_HOSTS:-/run/secrets/backup-ssh/known_hosts}"

# Notifikasi Telegram admin bila terjadi kegagalan.
TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}"
TELEGRAM_ADMIN_CHAT_ID="${TELEGRAM_ADMIN_CHAT_ID:-}"

mkdir -p "$BACKUP_DIR"

send_alert() {
  local msg="$1"
  if [[ -z "$TELEGRAM_BOT_TOKEN" || -z "$TELEGRAM_ADMIN_CHAT_ID" ]]; then
    return 0
  fi
  curl -fsS --max-time 15 -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
    --data-urlencode "chat_id=${TELEGRAM_ADMIN_CHAT_ID}" \
    --data-urlencode "text=${msg}" >/dev/null 2>&1 || true
}

write_offsite_status() {
  local status="$1"
  local file_name="$2"
  local remote_path="$3"
  local disk_free="$4"
  local err_msg="$5"
  local now_iso
  now_iso="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  # Escape kutip ganda untuk JSON sederhana.
  err_msg="${err_msg//\\/\\\\}"
  err_msg="${err_msg//\"/\\\"}"
  err_msg="${err_msg//$'\n'/ }"
  local tmp_status="$BACKUP_DIR/.offsite_status.json.tmp"
  cat > "$tmp_status" <<EOF
{
  "enabled": true,
  "encrypted": true,
  "status": "${status}",
  "last_sync_at": "${now_iso}",
  "last_file": "${file_name}",
  "remote_host": "${BACKUP_VPS2_HOST}",
  "remote_path": "${remote_path}",
  "remote_disk_free_bytes": ${disk_free:-0},
  "error": "${err_msg}"
}
EOF
  chmod 644 "$tmp_status"
  mv -f "$tmp_status" "$BACKUP_DIR/offsite_status.json"
}

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
date_path="$(TZ=Asia/Jakarta date +%Y/%m/%d)"
filename="ila-${stamp}.dump"
target="${BACKUP_DIR}/${filename}"

on_local_error() {
  local rc=$?
  echo "[backup] GAGAL (exit=${rc})" >&2
  send_alert "[ILA BACKUP ALERT] Backup harian PostgreSQL GAGAL pada ${stamp} (exit=${rc}). Segera cek log /var/backups/ila/backup.log di VPS 1."
  exit "$rc"
}
trap on_local_error ERR

echo "[backup] menulis ${target}"
pg_dump --dbname="$DB_DSN" --format=custom --no-owner --no-privileges --file="$target"

# Verifikasi isi arsip: backup yang tidak bisa dibaca dianggap tidak ada.
echo "[backup] memverifikasi arsip"
pg_restore --list "$target" > /dev/null

checksum="$(sha256sum "$target" | awk '{print $1}')"
echo "${checksum}  ${filename}" >> "$BACKUP_DIR/SHA256SUMS"
chmod 664 "$target" "$BACKUP_DIR/SHA256SUMS" 2>/dev/null || true

# Salinan mingguan dibuat pada hari Minggu (WIB) untuk arsip lokal tambahan.
if [[ "$(TZ=Asia/Jakarta date +%u)" == "7" ]]; then
  weekly="$BACKUP_DIR/weekly/${filename}"
  mkdir -p "$BACKUP_DIR/weekly"
  cp "$target" "$weekly"
  echo "[backup] salinan mingguan: ${weekly}"
fi

# Salinan ke REMOTE_DIR lokal bila disiapkan.
if [[ -n "$REMOTE_DIR" && -d "$REMOTE_DIR" ]]; then
  cp "$target" "$REMOTE_DIR/" 2>/dev/null || true
  echo "${checksum}  ${filename}" >> "$REMOTE_DIR/SHA256SUMS" 2>/dev/null || true
fi

# --- Offsite terenkripsi (age public key) ke VPS 2 (append-only) ----------
trap - ERR
if [[ -n "$BACKUP_AGE_PUBLIC_KEY" && -n "$BACKUP_VPS2_HOST" ]]; then
  enc_name="${filename}.age"
  enc_tmp="$(mktemp "${BACKUP_DIR}/.${enc_name}.XXXXXX")"
  cleanup_enc() { rm -f "$enc_tmp"; }
  trap cleanup_enc EXIT

  if ! command -v age >/dev/null 2>&1; then
    echo "[backup] ERROR: binary age tidak ditemukan" >&2
    write_offsite_status "error" "$enc_name" "${date_path}/${enc_name}" 0 "binary age tidak tersedia di container backup"
    send_alert "[ILA BACKUP ALERT] Offsite sync ke VPS 2 gagal: binary age tidak tersedia."
  elif [[ ! -r "$BACKUP_SSH_KEY" ]]; then
    echo "[backup] ERROR: kunci SSH backup tidak ditemukan di ${BACKUP_SSH_KEY}" >&2
    write_offsite_status "error" "$enc_name" "${date_path}/${enc_name}" 0 "kunci SSH backup tidak ditemukan"
    send_alert "[ILA BACKUP ALERT] Offsite sync ke VPS 2 gagal: kunci SSH backup tidak ditemukan."
  else
    echo "[backup] mengenkripsi ${filename} dengan age public key"
    if ! age -r "$BACKUP_AGE_PUBLIC_KEY" -o "$enc_tmp" "$target"; then
      echo "[backup] ERROR: gagal mengenkripsi arsip dengan age" >&2
      write_offsite_status "error" "$enc_name" "${date_path}/${enc_name}" 0 "gagal enkripsi age"
      send_alert "[ILA BACKUP ALERT] Enkripsi age untuk ${filename} gagal."
    else
      enc_sha="$(sha256sum "$enc_tmp" | awk '{print $1}')"
      ssh_opts=(-i "$BACKUP_SSH_KEY" -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15)
      if [[ -r "$BACKUP_SSH_KNOWN_HOSTS" ]]; then
        ssh_opts+=(-o "UserKnownHostsFile=${BACKUP_SSH_KNOWN_HOSTS}" -o StrictHostKeyChecking=yes)
      else
        ssh_opts+=(-o StrictHostKeyChecking=accept-new)
      fi

      echo "[backup] mengirim ${enc_name} ke VPS 2 (${BACKUP_VPS2_HOST}:backup-ila/${date_path}/${enc_name})"
      set +e
      remote_out="$(ssh "${ssh_opts[@]}" "${BACKUP_VPS2_USER}@${BACKUP_VPS2_HOST}" "receive ${date_path} ${enc_name} ${enc_sha}" < "$enc_tmp" 2>&1)"
      ssh_rc=$?
      set -e

      if [[ "$ssh_rc" -eq 0 ]]; then
        disk_free="$(echo "$remote_out" | sed -n 's/.*disk_free_bytes=\([0-9]*\).*/\1/p' | tail -n 1)"
        echo "[backup] offsite OK: ${remote_out}"
        write_offsite_status "ok" "$enc_name" "backup-ila/${date_path}/${enc_name}" "${disk_free:-0}" ""
      else
        disk_free="$(echo "$remote_out" | sed -n 's/.*disk_free_bytes=\([0-9]*\).*/\1/p' | tail -n 1)"
        echo "[backup] offsite GAGAL (rc=${ssh_rc}): ${remote_out}" >&2
        write_offsite_status "error" "$enc_name" "backup-ila/${date_path}/${enc_name}" "${disk_free:-0}" "$remote_out"
        if [[ "$ssh_rc" -eq 28 ]]; then
          send_alert "[ILA BACKUP ALERT] Disk VPS 2 hampir penuh (<2 GB). Upload backup ${enc_name} ditahan: ${remote_out}"
        else
          send_alert "[ILA BACKUP ALERT] Upload backup terenkripsi ${enc_name} ke VPS 2 gagal (rc=${ssh_rc}): ${remote_out}"
        fi
      fi
    fi
  fi
  rm -f "$enc_tmp"
  trap - EXIT
fi

# --- Retensi lokal VPS 1 (keep N file harian otomatis terbaru by count) ---
# Hanya menyapu berkas cron otomatis (ila-20*.dump), tidak pernah menghapus
# snapshot manual (ila-manual-*) atau pra-restore (ila-prerestore-*).
mapfile -t auto_dumps < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'ila-20*.dump' -printf '%T@ %p\n' 2>/dev/null | sort -rn | awk '{print $2}')
if [[ "${#auto_dumps[@]}" -gt "$DAILY_KEEP" ]]; then
  for old in "${auto_dumps[@]:$DAILY_KEEP}"; do
    echo "[backup] menghapus arsip lokal lama: $(basename "$old")"
    rm -f "$old"
  done
fi

# Retensi mingguan lokal berdasarkan jumlah berkas terbaru.
if [[ -d "$BACKUP_DIR/weekly" ]]; then
  mapfile -t weekly_dumps < <(find "$BACKUP_DIR/weekly" -maxdepth 1 -type f -name 'ila-20*.dump' -printf '%T@ %p\n' 2>/dev/null | sort -rn | awk '{print $2}')
  if [[ "${#weekly_dumps[@]}" -gt "$WEEKLY_KEEP" ]]; then
    for old in "${weekly_dumps[@]:$WEEKLY_KEEP}"; do
      rm -f "$old"
    done
  fi
fi

# --- Arsip log mingguan ---------------------------------------------------
LOG_SOURCE="${LOG_DIR_HOST:-/var/log/ila}"
if [[ -d "$LOG_SOURCE" ]]; then
  if [[ "$(TZ=Asia/Jakarta date +%u)" == "7" ]]; then
    mkdir -p "$BACKUP_DIR/logs"
    arsip="$BACKUP_DIR/logs/ila-log-${stamp}.tar.gz"
    tar -czf "$arsip" -C "$(dirname "$LOG_SOURCE")" "$(basename "$LOG_SOURCE")" 2>/dev/null || true
    if [[ -f "$arsip" ]]; then
      echo "[backup] arsip log mingguan: ${arsip}"
    fi
  fi
  find "$BACKUP_DIR/logs" -name 'ila-log-*.tar.gz' -type f -mtime "+$((WEEKLY_KEEP * 7))" -delete 2>/dev/null || true
fi

echo "[backup] selesai: ${target} (${checksum})"
