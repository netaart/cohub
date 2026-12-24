#!/usr/bin/env bash
set -euo pipefail

dockerfile="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/Dockerfile"

die() { echo "pin-checksums: $*" >&2; exit 1; }

for tool in curl jq; do
  command -v "$tool" >/dev/null || die "$tool is required"
done

version() {
  local value
  value=$(sed -nE "s/^ARG $1=([^[:space:]]+)$/\1/p" "$dockerfile" | head -n 1)
  [[ -n $value ]] || die "ARG $1=<version> not found in $dockerfile"
  printf '%s' "$value"
}

fetch() { curl -fsSL --retry 3 "$1" || die "could not download $1"; }

digest_for() { awk -v f="$1" '!found && ($2 == f || $2 == "*" f) { print $1; found = 1 }'; }

pin() {
  local name=$1 value=$2 tmp
  [[ $value =~ ^[0-9a-f]{64}([0-9a-f]{64})?$ ]] || die "no published checksum found for $name"
  grep -qE "^ARG $name=" "$dockerfile" || die "ARG $name not found in $dockerfile"
  tmp=$(mktemp)
  sed -E "s|^ARG $name=.*$|ARG $name=$value|" "$dockerfile" > "$tmp"
  cat "$tmp" > "$dockerfile"
  rm -f "$tmp"
  echo "$name=$value"
}

blender=$(version BLENDER_VERSION)
pin BLENDER_SHA256 "$(fetch "https://download.blender.org/release/Blender${blender%.*}/blender-${blender}.sha256" \
  | digest_for "blender-${blender}-linux-x64.tar.xz")"

godot=$(version GODOT_VERSION)
pin GODOT_SHA512 "$(fetch "https://github.com/godotengine/godot-builds/releases/download/${godot}-stable/SHA512-SUMS.txt" \
  | digest_for "Godot_v${godot}-stable_linux.x86_64.zip")"

go=$(version GO_VERSION)
pin GO_SHA256 "$(fetch "https://go.dev/dl/?mode=json&include=all" \
  | jq -r --arg file "go${go}.linux-amd64.tar.gz" 'first(.[].files[] | select(.filename == $file) | .sha256) // empty')"

ripgrep=$(version RIPGREP_VERSION)
pin RIPGREP_SHA256 "$(fetch "https://github.com/BurntSushi/ripgrep/releases/download/${ripgrep}/ripgrep-${ripgrep}-x86_64-unknown-linux-musl.tar.gz.sha256" \
  | digest_for "ripgrep-${ripgrep}-x86_64-unknown-linux-musl.tar.gz")"

jq_version=$(version JQ_VERSION)
pin JQ_SHA256 "$(fetch "https://github.com/jqlang/jq/releases/download/jq-${jq_version}/sha256sum.txt" \
  | digest_for "jq-linux-amd64")"
