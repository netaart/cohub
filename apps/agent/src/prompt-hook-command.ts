const INPUT_ENV_CHUNK = 96 * 1024;
const INPUT_ENV_PREFIX = "COHUB_HOOK_INPUT_";

export function encodePromptHookInput(input: string) {
  const encoded = Buffer.from(input, "utf8").toString("base64");
  const chunks: Record<string, string> = {};
  for (let offset = 0, index = 0; offset < encoded.length; offset += INPUT_ENV_CHUNK, index += 1) {
    chunks[`${INPUT_ENV_PREFIX}${index}`] = encoded.slice(offset, offset + INPUT_ENV_CHUNK);
  }
  return chunks;
}

/**
 * `process.start` has no stdin, so the input rides in env chunks and is piped into the hook.
 * No pipefail: the exit status is the hook's own, even when it never reads its input.
 */
export function buildPromptHookCommand(run: string, chunks: number) {
  const names = Array.from({ length: chunks }, (_, index) => `${INPUT_ENV_PREFIX}${index}`);
  return [
    `printf %s ${names.map((name) => `"$${name}"`).join("")} | base64 -d | (`,
    names.length ? `unset ${names.join(" ")}` : ":",
    "set -eu",
    run,
    ")",
  ].join("\n");
}
