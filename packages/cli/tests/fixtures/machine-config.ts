import { execFileSync } from "node:child_process";
import { join } from "node:path";

/** Where the CLI keeps this endpoint's machine config, as its own command reports it. */
export function endpointConfig(env: NodeJS.ProcessEnv): string {
  const status = execFileSync(process.execPath, ["--import", "tsx", join(import.meta.dirname, "../../src/index.ts"), "machine", "service", "status", "--json"], { env, cwd: join(import.meta.dirname, "../.."), encoding: "utf8" });
  return (JSON.parse(status) as { log: string }).log.replace(/\.log$/, ".json");
}
