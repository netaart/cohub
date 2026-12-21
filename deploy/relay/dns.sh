#!/usr/bin/env bash
set -euo pipefail
: "${CLOUDFLARE_API_TOKEN:?Missing Cloudflare token}"
: "${RELAY_HOST:?Missing relay host}"

cf() {
  local path=$1
  shift
  curl --silent --show-error --fail-with-body "https://api.cloudflare.com/client/v4/$path" \
    -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'Content-Type: application/json' "$@" |
    jq -e 'if .success then .result else error(.errors | tostring) end'
}

zone=$(cf 'zones?name=cohub.live&status=active' | jq -er 'if length == 1 then .[0].id else error("Expected one active cohub.live zone") end')
for name in "$RELAY_HOST" "*.$RELAY_HOST"; do
  records=$(cf "zones/$zone/dns_records" --get --data-urlencode "name=$name")
  if jq -e 'any(.[]; .proxied == true)' <<< "$records" >/dev/null; then
    echo "Keeping proxied DNS for $name"
  elif [[ $(jq length <<< "$records") != 0 ]]; then
    echo "::error::Existing DNS for $name is not proxied. Review it in Cloudflare."
    exit 1
  else
    # A route-only Worker needs a proxied record but has no origin server.
    data=$(jq -n --arg name "$name" '{type:"A", name:$name, content:"192.0.2.1", proxied:true, ttl:1}')
    cf "zones/$zone/dns_records" --data "$data" >/dev/null
    echo "Created proxied DNS for $name"
  fi
done
