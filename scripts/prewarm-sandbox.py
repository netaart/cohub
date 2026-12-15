#!/usr/bin/env python3
"""Temporarily warm sandbox images on the API's sandbox node pools, including placement pools."""

import argparse
import json
import os
import re
import signal
import sys
import subprocess
import time
import uuid

SETTINGS = {"SANDBOX_NODE_SELECTOR", "SANDBOX_TOLERATIONS", "SANDBOX_IMAGE_PULL_SECRET"}


def kubectl(namespace, *args, manifest=None):
    result = subprocess.run(
        [
            os.environ.get("KUBECTL", "kubectl"),
            "--request-timeout=30s",
            "-n",
            namespace,
            *args,
        ],
        input=json.dumps(manifest) if manifest else None,
        text=True,
        capture_output=True,
        check=False,
        timeout=150,
    )
    if result.returncode:
        raise RuntimeError(f"kubectl {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout


def load_settings(namespace, deployment):
    spec = json.loads(kubectl(namespace, "get", "deployment", deployment, "-o", "json"))
    containers = spec["spec"]["template"]["spec"]["containers"]
    if len(containers) != 1:
        raise ValueError("Expected one API container")
    container = containers[0]
    settings = {}
    for source in container.get("envFrom", []):
        if "configMapRef" in source:
            data = json.loads(
                kubectl(
                    namespace,
                    "get",
                    "configmap",
                    source["configMapRef"]["name"],
                    "-o",
                    "json",
                )
            )
            prefix = source.get("prefix", "")
            settings.update(
                {
                    prefix + k: v
                    for k, v in data.get("data", {}).items()
                    if prefix + k in SETTINGS
                }
            )
    for entry in container.get("env", []):
        if entry["name"] in SETTINGS:
            if "valueFrom" in entry:
                raise ValueError(
                    f"{entry['name']} must be a literal API environment value for prewarming"
                )
            settings[entry["name"]] = entry.get("value", "")
    return settings


def load_placement_pools(namespace):
    resource = json.loads(kubectl(namespace, "get", "configmap", "sandbox-prewarm-targets", "-o", "json"))
    raw = (resource.get("data") or {}).get("pools.json")
    if not raw:
        raise ValueError("sandbox-prewarm-targets has no pools.json; check the user worker sync")
    pools = json.loads(raw)
    if not isinstance(pools, list):
        raise ValueError("Expected a list in sandbox-prewarm-targets/pools.json")
    for pool in pools:
        name = pool.get("name") if isinstance(pool, dict) else None
        if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?", name):
            raise ValueError("Invalid prewarm pool name")
        if "nodeSelector" in pool and (not isinstance(pool["nodeSelector"], dict) or not pool["nodeSelector"]):
            raise ValueError("Invalid prewarm nodeSelector")
        if "tolerations" in pool and not isinstance(pool["tolerations"], list):
            raise ValueError("Invalid prewarm tolerations")
    return pools


def summary(line):
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as output:
            print(line, file=output)


def warn(message):
    prefix = "::warning::" if os.environ.get("GITHUB_ACTIONS") else "Warning: "
    print(prefix + " ".join(message.splitlines()), file=sys.stderr, flush=True)


def pairs(value):
    result = {}
    for entry in filter(None, (part.strip() for part in value.split(","))):
        key, separator, val = entry.partition("=")
        if not separator or not key.strip() or not val.strip():
            raise ValueError(f"Expected key=value, got {entry!r}")
        result[key.strip()] = val.strip()
    return result


def default_scheduling(settings):
    selector = pairs(settings.get("SANDBOX_NODE_SELECTOR", ""))
    tolerations = []
    for entry in filter(
        None,
        (part.strip() for part in settings.get("SANDBOX_TOLERATIONS", "").split(",")),
    ):
        value, separator, effect = entry.rpartition(":")
        if not separator:
            value, effect = entry, "NoSchedule"
        if effect not in {"NoSchedule", "PreferNoSchedule", "NoExecute"}:
            raise ValueError(f"Invalid toleration effect: {effect}")
        parsed = pairs(value)
        if not parsed:
            raise ValueError(f"Expected key=value:Effect, got {entry!r}")
        for key, val in parsed.items():
            tolerations.append(
                {"key": key, "operator": "Equal", "value": val, "effect": effect}
            )
    return selector, tolerations


def scheduling_targets(settings, pools):
    selector, tolerations = default_scheduling(settings)
    # The default pool always comes first; its unset fields, like any pool's, fall back to the API env.
    targets, seen = [], set()
    for pool in {"default": {"name": "default"}, **{pool["name"]: pool for pool in pools}}.values():
        target = {
            "pool": pool["name"],
            "nodeSelector": pool.get("nodeSelector") or selector,
            "tolerations": pool["tolerations"] if "tolerations" in pool else tolerations,
        }
        if not target["nodeSelector"]:
            raise ValueError(
                f"No node selector for pool {pool['name']}: set SANDBOX_NODE_SELECTOR or the pool's nodeSelector; refusing cluster-wide prewarming"
            )
        key = json.dumps([target["nodeSelector"], target["tolerations"]], sort_keys=True)
        if key not in seen:
            seen.add(key)
            targets.append(target)
    return targets


def build_manifest(name, namespace, settings, images, target):
    labels = {
        "app.kubernetes.io/name": "sandbox-image-prewarm",
        "cohub.run/prewarm": name,
    }
    containers = [
        {
            "name": f"image-{index}",
            "image": image,
            "imagePullPolicy": "IfNotPresent",
            "command": ["/bin/sleep", "infinity"],
            "resources": {
                "requests": {"cpu": "1m", "memory": "8Mi"},
                "limits": {"memory": "32Mi"},
            },
            "securityContext": {
                "allowPrivilegeEscalation": False,
                "readOnlyRootFilesystem": True,
                "capabilities": {"drop": ["ALL"]},
            },
        }
        for index, image in enumerate(dict.fromkeys(images))
    ]
    pod = {
        "nodeSelector": target["nodeSelector"],
        "tolerations": target["tolerations"],
        "automountServiceAccountToken": False,
        "enableServiceLinks": False,
        "terminationGracePeriodSeconds": 1,
        "securityContext": {
            "runAsNonRoot": True,
            "runAsUser": 1000,
            "runAsGroup": 1000,
            "seccompProfile": {"type": "RuntimeDefault"},
        },
        "containers": containers,
    }
    secret = settings.get("SANDBOX_IMAGE_PULL_SECRET", "gitea-registry").strip()
    if secret:
        pod["imagePullSecrets"] = [{"name": secret}]
    return {
        "apiVersion": "apps/v1",
        "kind": "DaemonSet",
        "metadata": {"name": name, "namespace": namespace, "labels": labels},
        "spec": {
            "selector": {"matchLabels": labels},
            "template": {"metadata": {"labels": labels}, "spec": pod},
        },
    }


def is_ready(resource):
    status = resource.get("status", {})
    desired = status.get("desiredNumberScheduled", 0)
    return (
        status.get("observedGeneration", 0) >= resource["metadata"].get("generation", 1)
        and desired > 0
        and status.get("updatedNumberScheduled", 0) == desired
        and status.get("numberReady", 0) == desired
        and status.get("numberUnavailable", 0) == 0
    )


def is_settled_empty(resource):
    status = resource.get("status", {})
    return (
        status.get("observedGeneration", 0) >= resource["metadata"].get("generation", 1)
        and status.get("desiredNumberScheduled", 0) == 0
    )


def prewarm(jobs, timeout):
    pending = {manifest["metadata"]["name"]: (pool, manifest) for pool, manifest in jobs}
    created = []
    started = time.monotonic()
    counts = {}
    summary("| Pool | Ready nodes | Elapsed | Status |\n|---|---:|---:|---|")
    try:
        for _, manifest in jobs:
            print(kubectl(manifest["metadata"]["namespace"], "create", "-f", "-", manifest=manifest), flush=True)
            created.append(manifest)
        deadline = time.monotonic() + timeout
        while pending and time.monotonic() < deadline:
            for name, (pool, manifest) in list(pending.items()):
                namespace = manifest["metadata"]["namespace"]
                resource = json.loads(kubectl(namespace, "get", "daemonset", name, "-o", "json"))
                status = resource.get("status", {})
                counts[name] = f"{status.get('numberReady', 0)}/{status.get('desiredNumberScheduled', 0)}"
                print(f"Prewarm {name} ({pool}): {counts[name]} nodes ready", flush=True)
                if is_ready(resource):
                    print(kubectl(namespace, "get", "pods", "-l", f"cohub.run/prewarm={name}", "-o", "wide"), flush=True)
                    result = "Ready"
                elif pool != "default" and is_settled_empty(resource):
                    print(f"Prewarm {name} ({pool}): no matching nodes; skipped", flush=True)
                    result = "Skipped (empty)"
                else:
                    continue
                summary(f"| {pool} | {counts[name]} | {time.monotonic() - started:.0f}s | {result} |")
                del pending[name]
            if pending:
                time.sleep(5)
        if pending:
            pools = ", ".join(pool for pool, _ in pending.values())
            raise TimeoutError(
                f"Prewarming timed out after {timeout}s for {pools} (including zero matching nodes)"
            )
    except Exception:
        for name, (pool, manifest) in pending.items():
            summary(f"| {pool} | {counts.get(name, '-')} | {time.monotonic() - started:.0f}s | Incomplete |")
            try:
                print(kubectl(manifest["metadata"]["namespace"], "describe", "pods", "-l", f"cohub.run/prewarm={name}"), flush=True)
            except (OSError, RuntimeError, subprocess.SubprocessError) as error:
                print(f"Unable to collect diagnostics: {error}", flush=True)
        raise
    finally:
        for manifest in created:
            print(
                kubectl(
                    manifest["metadata"]["namespace"],
                    "delete",
                    "daemonset",
                    manifest["metadata"]["name"],
                    "--ignore-not-found",
                    "--cascade=foreground",
                    "--wait=true",
                    "--timeout=120s",
                ),
                flush=True,
            )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env", choices=["dev", "prod"], required=True)
    parser.add_argument(
        "--image",
        action="append",
        required=True,
        help="Exact image reference; repeat for game",
    )
    parser.add_argument(
        "--timeout", type=int, default=600, help="Readiness timeout in seconds"
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Read configuration and print the manifest without creating resources",
    )
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    suffix = "-dev" if args.env == "dev" else ""
    namespace, deployment = f"cohub{suffix}", f"cohub-api{suffix}"
    summary("### Sandbox image prewarm\n")
    settings = load_settings(namespace, deployment)
    try:
        pools = load_placement_pools(namespace)
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        warn(f"Cannot read sandbox-prewarm-targets; warming API defaults only: {error}")
        summary("**Degraded: sandbox-prewarm-targets unavailable. Only API defaults were selected.**\n")
        pools = []
    base = f"sandbox-prewarm-{uuid.uuid4().hex[:12]}"
    jobs = [
        (
            target["pool"],
            build_manifest(
                base if index == 0 else f"{base}-p{index}",
                f"cohub-sessions{suffix}",
                settings,
                args.image,
                target,
            ),
        )
        for index, target in enumerate(scheduling_targets(settings, pools))
    ]
    if args.dry_run:
        print(json.dumps([manifest for _, manifest in jobs], indent=2))
        return

    def interrupt(_signum, _frame):
        raise KeyboardInterrupt("Prewarming interrupted")

    signal.signal(signal.SIGTERM, interrupt)
    prewarm(jobs, args.timeout)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        warn(f"Sandbox image prewarm failed: {error}")
        raise
