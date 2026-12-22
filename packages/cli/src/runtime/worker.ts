import { enableEnvProxy } from "../env-proxy.js";
import { runRuntime, type RuntimeLaunch } from "./supervisor.js";
import type { LocalHarness } from "@neta-art/cohub";
import { discoverHarnesses, installedHarnesses } from "./harnesses/index.js";
import { serializeDiagnosticError } from "./diagnostics.js";
import { successorServes } from "./detached.js";
import { runtimeInstanceDirectory } from "./instance.js";
import type { RuntimeSummary } from "./presentation.js";

enableEnvProxy();

const notify = (message: Record<string, unknown>) => {
  // The launcher deliberately disconnects after its one-shot summary.
  if (process.connected) process.send?.(message, () => undefined);
};

process.once("message", (config: RuntimeLaunch) => {
  void (async () => {
    let launch = config;
    if (config.machine) {
      // Its machine ends it by closing the channel, also when that process dies.
      process.once("disconnect", () => process.emit("SIGTERM"));
      const executables = {};
      const skipped = (harness: LocalHarness, error: unknown) => notify({ type: "skipped", harness, error: serializeDiagnosticError(error).message });
      const capabilities = await discoverHarnesses(await installedHarnesses(config.root, executables), executables, config.root, skipped);
      if (!process.connected) return;
      launch = { ...config, capabilities, harnesses: capabilities.harnesses };
    }
    for (;;) {
      let runtimeId = "";
      const handedTo = await runRuntime(launch, (status: RuntimeSummary) => {
        runtimeId = status.runtimeId;
        notify({ type: "status", status });
      }, undefined, (event) => {
        notify({ type: "diagnostic", event });
      });
      if (!handedTo || await successorServes(runtimeInstanceDirectory(config.identity, config.spaceId), runtimeId)) return;
      launch = { ...config, resume: { runtimeId }, skipUpdate: handedTo, importHistory: false, display: undefined };
    }
  })().catch((error) => {
    notify({ type: "failed", error: serializeDiagnosticError(error).message });
    process.exitCode = 1;
  }).finally(() => {
    if (process.connected) process.disconnect?.();
  });
});
