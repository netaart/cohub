#!/usr/bin/env bash
set -euo pipefail
: "${RELAY_TOKEN_SECRET:?Missing relay secret}"
: "${KUBE_CONFIG:?Missing Kubernetes configuration}"
case "$TARGET:$RELAY_HOST:$PREVIEW_HOST" in
  dev:relay-dev.cohub.live:preview-dev.cohub.live) suffix=-dev ;;
  prod:relay.cohub.live:preview.cohub.live) suffix='' ;;
  *) echo 'Invalid target, relay host and preview host' >&2; exit 1 ;;
esac

umask 077
KUBECONFIG=$(mktemp)
export KUBECONFIG
trap 'rm -f "$KUBECONFIG"' EXIT
printf '%s' "$KUBE_CONFIG" | base64 -d > "$KUBECONFIG"
unset KUBE_CONFIG
k() { kubectl -n "cohub$suffix" "$@"; }
api="cohub-api$suffix"
fs="cohub-fs-api$suffix"
agent="cohub-agent$suffix"
k get deployment "$api" "$fs" "$agent" -o name
k get secret "$api-secrets" "$agent-secrets" -o name
for service in "$api" "$agent"; do
  jq -n '{stringData: {RELAY_URL: ("https://" + env.RELAY_HOST), RELAY_TOKEN_SECRET: env.RELAY_TOKEN_SECRET, RELAY_PREVIEW_HOST: env.PREVIEW_HOST}}' |
    k patch secret "$service-secrets" --type=merge --patch-file=/dev/stdin
done
unset RELAY_TOKEN_SECRET
# Existing Agent deployments enumerate secret keys. Image-only rollouts do not update this list.
patch=$(jq -n --arg name "$agent-secrets" --arg now "$(date -u +%FT%TZ)" '{spec:{template:{metadata:{annotations:{"kubectl.kubernetes.io/restartedAt":$now}},spec:{containers:[{name:"agent",env:[
  ("RELAY_URL","RELAY_TOKEN_SECRET") as $key | {name:$key,valueFrom:{secretKeyRef:{name:$name,key:$key,optional:true}}}
]}]}}}}')
k patch deployment "$agent" --type=strategic -p "$patch"
k rollout restart "deployment/$api"
k rollout restart "deployment/$fs"
for service in "$api" "$fs" "$agent"; do
  k rollout status "deployment/$service" --timeout=300s
done
