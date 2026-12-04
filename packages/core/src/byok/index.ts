export * from "./crypto.js";
export * from "./events.js";
export * from "./limits.js";
export * from "./store.js";
export * from "./vault.js";

export const BYOK_REFRESH_JOB = "byok.refresh";
export const BYOK_REFRESH_SCHEDULER_ID = "byok-refresh";
export const BYOK_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
/**
 * Tokens expiring within this window are refreshed ahead of use, which also
 * keeps idle sign-ins alive. CLIProxyAPI's lead for Codex.
 */
export const BYOK_REFRESH_LEAD_MS = 96 * 60 * 60 * 1000;
/** How often each provider's models are discovered again. CLIProxyAPI's catalog interval. */
export const BYOK_MODEL_SYNC_INTERVAL_MS = 3 * 60 * 60 * 1000;
