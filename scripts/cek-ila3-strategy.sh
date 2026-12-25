#!/usr/bin/env bash
#
# Membandingkan isi ila-strategy/ila3/ dengan sumber aslinya di go-trade/pkg/ila3/.
#
# Terpisah dari scripts/cek-ila-strategy.sh (ILA 2.0) agar ILA 2.0 dan ILA 3.0
# berjalan mandiri tanpa saling mengganggu.
#
# Pemakaian:
#   scripts/cek-ila3-strategy.sh                      # pakai path bawaan
#   ILA_SUMBER=/path/go-trade scripts/cek-ila3-strategy.sh
#
# Menyalin ulang setelah aturan ILA 3.0 berubah:
#   scripts/cek-ila3-strategy.sh --salin

set -euo pipefail

AKAR_PLATFORM="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUMBER="${ILA_SUMBER:-${AKAR_PLATFORM}/../go-trade}"
TUJUAN="${AKAR_PLATFORM}/ila-strategy"

MODE_SALIN=0
if [[ "${1:-}" == "--salin" ]]; then
  MODE_SALIN=1
fi

if [[ ! -d "${SUMBER}/pkg/ila3" ]]; then
  echo "GAGAL: sumber tidak ditemukan di ${SUMBER}/pkg/ila3" >&2
  echo "        Setel ILA_SUMBER ke folder go-trade." >&2
  exit 2
fi

seragamkan() {
  sed -E 's#"ila-(engine/pkg|strategy)/indicators"#"MODULE/indicators"#g' "$1" | tr -d '\r'
}

if [[ ${MODE_SALIN} -eq 1 ]]; then
  mkdir -p "${TUJUAN}/ila3"
  cp "${SUMBER}"/pkg/ila3/*.go "${TUJUAN}/ila3/"
  perl -pi -e 's#"ila-engine/pkg/indicators"#"ila-strategy/indicators"#g' \
    "${TUJUAN}"/ila3/*.go

  SHA="$(git -C "${SUMBER}" rev-parse HEAD 2>/dev/null || echo "tidak-diketahui")"
  echo "Disalin ulang dari ${SUMBER}/pkg/ila3 (commit ${SHA})."
  echo "Jangan lupa: perbarui commit SHA di ila-strategy/ASAL_ILA3.md dan naikkan"
  echo "Version di ila-strategy/ila3/version.go bila aturan trading ILA 3.0 berubah."
  exit 0
fi

BEDA=0
DIBANDINGKAN=0
for BERKAS in "${SUMBER}/pkg/ila3"/*.go; do
  NAMA="$(basename "${BERKAS}")"

  if [[ ! -f "${TUJUAN}/ila3/${NAMA}" ]]; then
    echo "HILANG   ila3/${NAMA} ada di sumber, tidak ada di ila-strategy"
    BEDA=1
    continue
  fi

  if ! diff -q <(seragamkan "${BERKAS}") <(seragamkan "${TUJUAN}/ila3/${NAMA}") >/dev/null; then
    echo "BERBEDA  ila3/${NAMA}"
    BEDA=1
  fi
  DIBANDINGKAN=$((DIBANDINGKAN + 1))
done

if [[ ${DIBANDINGKAN} -eq 0 ]]; then
  echo "GAGAL: tidak ada berkas yang dibandingkan. Periksa ILA_SUMBER=${SUMBER}" >&2
  exit 2
fi

for BERKAS in "${TUJUAN}/ila3"/*.go; do
  NAMA="$(basename "${BERKAS}")"
  if [[ ! -f "${SUMBER}/pkg/ila3/${NAMA}" ]]; then
    echo "TAMBAHAN ila3/${NAMA} hanya ada di ila-strategy"
  fi
done

if [[ ${BEDA} -eq 1 ]]; then
  echo "" >&2
  echo "Aturan ILA 3.0 di platform BERBEDA dari engine live." >&2
  echo "Hasil backtest ILA 3.0 tidak akan mencerminkan perilaku sebenarnya." >&2
  echo "Jalankan ulang dengan --salin bila memang ingin menyelaraskan." >&2
  exit 1
fi

echo "Sepakat: ${DIBANDINGKAN} berkas dibandingkan, ila-strategy/ila3 identik dengan ${SUMBER}/pkg/ila3."
