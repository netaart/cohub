#!/usr/bin/env bash
set -euo pipefail

url=$1 sum=$2 dest=$3

case ${#sum} in
  64) tool=sha256sum ;;
  128) tool=sha512sum ;;
  *) echo "fetch-verified: expected a SHA-256 or SHA-512 hex digest for $url, got '$sum'" >&2; exit 2 ;;
esac

curl -fsSL --retry 3 "$url" -o "$dest"
if ! printf '%s  %s\n' "$sum" "$dest" | "$tool" --check --strict --status; then
  rm -f "$dest"
  echo "fetch-verified: checksum mismatch for $url" >&2
  echo "If you bumped its version, run apps/sandbox/scripts/pin-checksums.sh and commit the result." >&2
  exit 1
fi
