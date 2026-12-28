#!/usr/bin/env bash
set -euo pipefail

case "$1" in
  prod) limit=14 ;;
  dev) limit=3 ;;
  *) echo 'Expected prod or dev' >&2; exit 1 ;;
esac

assets=.svelte-kit/cloudflare/assets/_app/immutable
name="web-immutable-$1"
api="repos/$GITHUB_REPOSITORY/actions"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Artifact names are repository-wide, including pull request workflows.
runs=$(gh api "$api/artifacts?name=$name&per_page=100" | jq -r '
  .artifacts[] | select(.expired == false) | .workflow_run |
  select(.head_repository_id == .repository_id) | .id')

count=0
for run in $runs; do
  [[ "$run" != "$GITHUB_RUN_ID" ]] || continue
  source=$(gh api "$api/runs/$run")
  jq -e '.path == ".github/workflows/web-deploy-cloudflare.yml" and
    (.event == "push" or .event == "workflow_dispatch") and
    .conclusion == "success"' <<< "$source" > /dev/null || continue

  echo "Restoring $name from run $run"
  gh run download "$run" --name "$name" --dir "$tmp/$run"
  if [[ ! -d "$tmp/$run/chunks" || ! -d "$tmp/$run/entry" ]]; then
    echo "Unexpected immutable asset layout in run $run" >&2
    exit 1
  fi
  cp -R --update=none "$tmp/$run/." "$assets/"
  count=$((count + 1))
  if (( count >= limit )); then break; fi
done

echo "Retained immutable assets from $count previous $1 deployments."
