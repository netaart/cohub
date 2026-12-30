import "dotenv/config";
import "./tracing.js";
import { assertBillingProviderAvailable, configureBillingRuntime } from "@cohub/billing";
import { createLogger } from "@cohub/infra/logging";
import { CONNECTION_ACTION_FILE_NAME_HEADER, SPACE_HOOK_WEBHOOK_SECRET_HEADER } from "@cohub/protocol";
import { COHUB_SOURCE_HEADER_NAMES } from "@cohub/protocol/provenance";

import { serve } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { trace } from "@opentelemetry/api";
import { cors } from "hono/cors";
import { getCookie } from "hono/cookie";
import { httpInstrumentationMiddleware } from "@hono/otel";

import { applyTraceResponseHeaders, getActiveTraceIdentifiers, getOrCreateRequestId, runWithRequestTraceContext, serviceNameFromEnv, setRequestContextAttributes } from "@cohub/infra/tracing";
import { verifyUserAccessToken } from "@cohub/identity";

import { ASK_CHANGE_EXECUTION_SOURCE } from "@cohub/protocol";
import { getTokenFromRequest, type AuthUserProfile, consumeExecutionAuthFromToken, type ExecutionAuthPrincipal } from "./auth.js";
import { describeUserAccessTokenFailure } from "./auth-failure.js";
import { authenticateMachineRuntime, machineRuntimeMayCall, type MachineRuntimePrincipal } from "./machine-runtime.js";
import { recordAuthTrace, type AuthPrincipalType } from "./auth-observability.js";
import { isAccountDeactivated } from "./account-deactivation.js";
import { verifyPreviewSessionToken, type PreviewSessionPrincipal } from "./preview-sessions.js";
import { verifyAppSessionToken, type AppSessionPrincipal } from "./app-sessions.js";
import { isAppBrowserTokenLive } from "./lib/app-browser-epoch.js";
import { startMigrationRecovery } from "./channel-listeners.js";
import { expireMachineRuns } from "./machine-runs.js";
import { assertRequiredConfig, config } from "./config.js";

import router from "./routes/index.js";
import { handleApiError } from "./api-error.js";
import { resolveRequestSourceTurn } from "./lib/request-source.js";
import type { RequestSource } from "@cohub/protocol/provenance";

const logger = createLogger({ serviceName: "cohub-api" });
// ── Hono app ─────────────────────────────────────────────────────────────────

const app = new Hono<{
  Variables: {
    token: string | null;
    authUser: AuthUserProfile | null;
    executionAuth: ExecutionAuthPrincipal | null;
    previewSession: PreviewSessionPrincipal | null;
    appSession: AppSessionPrincipal | null;
    principal: { type: "user"; user: AuthUserProfile } | { type: "execution"; execution: ExecutionAuthPrincipal } | { type: "preview_session"; previewSession: PreviewSessionPrincipal } | { type: "app_session"; appSession: AppSessionPrincipal } | { type: "machine_runtime"; machineRuntime: MachineRuntimePrincipal } | null;
    requestId: string;
    traceId: string | null;
    /** Request provenance with the Turn a local harness could not name filled in. */
    requestSource: RequestSource | null;
  };
}>();

app.use(
  "*",
  httpInstrumentationMiddleware({
    serviceName: serviceNameFromEnv("cohub-api"),
    serviceVersion: process.env.IMAGE_TAG ?? "latest",
  }),
);

app.use(async (c, next) => {
  const requestId = getOrCreateRequestId(c.req.header("x-request-id"));
  c.set("requestId", requestId);
  await runWithRequestTraceContext({ requestId }, next);
  const ids = getActiveTraceIdentifiers(requestId);
  c.set("traceId", ids.traceId);
  setRequestContextAttributes(trace.getActiveSpan(), ids);
  applyTraceResponseHeaders(c.res.headers, ids);
});

app.use(
  cors({
    origin: (origin, c) => c.req.path.startsWith("/s/") && isPreviewHost(c.req.header("host"))
      ? null
      : origin || "*",
    allowMethods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Range",
      "Authorization",
      "X-Git-Token",
      "X-Request-Id",
      SPACE_HOOK_WEBHOOK_SECRET_HEADER,
      // Derived, so a new provenance header cannot be added without being allowed
      // here — a missing one fails every cross-origin browser request.
      ...COHUB_SOURCE_HEADER_NAMES,
      "Traceparent",
      "Tracestate",
      "Baggage",
      "Sentry-Trace",
    ],
    exposeHeaders: ["Accept-Ranges", "Content-Range", "X-Request-Id", "X-Trace-Id", "X-Span-Id", "Traceparent", "Tracestate", "Baggage", "Sentry-Trace", CONNECTION_ACTION_FILE_NAME_HEADER],
    credentials: true,
  }),
);

const PREVIEW_SESSION_COOKIE = "__preview_session";

const isPreviewHost = (host: string | undefined) => {
  const normalized = host?.split(":")[0]?.toLowerCase();
  return Boolean(
    normalized && config.previewHostnames.some((hostname) => normalized === hostname),
  );
};

const accountDeactivated = (c: Context, principalType: Exclude<AuthPrincipalType, "anonymous">) => {
  recordAuthTrace(trace.getActiveSpan(), {
    credentialPresent: true,
    principalType,
    outcome: "rejected",
    failureCategory: "account_deactivated",
  });
  c.header("Cache-Control", "private, no-store");
  return c.json({ code: "account_deactivated", message: "This account has been deactivated." }, 403);
};

app.use(async (c, next) => {
  const onPreviewHost = isPreviewHost(c.req.header("host"));
  const previewQueryToken =
    onPreviewHost && (c.req.path.startsWith("/s/") || c.req.path === "/__session")
      ? c.req.query("token")?.trim() || null
      : null;
  const token =
    getTokenFromRequest(c) ??
    previewQueryToken ??
    (onPreviewHost ? getCookie(c, PREVIEW_SESSION_COOKIE) ?? null : null);
  c.set("token", token);
  c.set("authUser", null);
  c.set("executionAuth", null);
  c.set("previewSession", null);
  c.set("appSession", null);
  c.set("principal", null);

  if (token) {
    const executionAuth = await consumeExecutionAuthFromToken(token).catch((error) => {
      logger.warn("[API] Failed to verify execution token:", error);
      return null;
    });
    if (executionAuth?.actorUserId && await isAccountDeactivated(executionAuth.actorUserId)) {
      return accountDeactivated(c, "execution");
    }
    if (executionAuth) {
      if (executionAuth.source === ASK_CHANGE_EXECUTION_SOURCE &&
          !(c.req.method === "POST" && c.req.path === "/api/generations/estimate") &&
          !(c.req.method === "GET" && c.req.path === "/api/models" && c.req.query("modelType") === "multimodal" &&
            (c.req.query("spaceId") ?? executionAuth.spaceId) === executionAuth.spaceId)) {
        return c.json({ code: "draft_read_only", message: "Draft handlers can only read models and estimate costs" }, 403);
      }
      c.set("executionAuth", executionAuth);
      c.set("principal", { type: "execution", execution: executionAuth });
      recordAuthTrace(trace.getActiveSpan(), {
        credentialPresent: true,
        principalType: "execution",
        outcome: "authenticated",
      });
      await next();
      return;
    }

    const machineRuntime = onPreviewHost ? null : await authenticateMachineRuntime(token);
    if (machineRuntime === "refused") return c.json({ message: "This machine no longer serves that Space" }, 401);
    if (machineRuntime) {
      if (!machineRuntimeMayCall(c.req.method, c.req.path)) return c.json({ message: "forbidden" }, 403);
      c.set("principal", { type: "machine_runtime", machineRuntime });
      recordAuthTrace(trace.getActiveSpan(), { credentialPresent: true, principalType: "machine_runtime", outcome: "authenticated" });
      await next();
      return;
    }

    if (onPreviewHost) {
      const previewSession = verifyPreviewSessionToken(token);
      if (previewSession && await isAccountDeactivated(previewSession.userUuid)) return accountDeactivated(c, "preview_session");
      if (previewSession) {
        c.set("previewSession", previewSession);
        c.set("principal", { type: "preview_session", previewSession });
        recordAuthTrace(trace.getActiveSpan(), {
          credentialPresent: true,
          principalType: "preview_session",
          outcome: "authenticated",
        });
        await next();
        return;
      }
    }

    const appSession = verifyAppSessionToken(token);
    if (appSession && !(await isAppBrowserTokenLive(appSession))) {
      recordAuthTrace(trace.getActiveSpan(), {
        credentialPresent: true,
        principalType: "anonymous",
        outcome: "rejected",
        failureCategory: "ended_app_session",
      });
      return c.json({ message: "App session ended" }, 401);
    }
    if (appSession && await isAccountDeactivated(appSession.userUuid)) return accountDeactivated(c, "app_session");
    if (appSession) {
      c.set("appSession", appSession);
      c.set("principal", { type: "app_session", appSession });
      recordAuthTrace(trace.getActiveSpan(), {
        credentialPresent: true,
        principalType: "app_session",
        outcome: "authenticated",
      });
      await next();
      return;
    }

    try {
      const authUser = await verifyUserAccessToken({ token, logtoEndpoint: config.logtoEndpoint });
      c.set("authUser", authUser);
      c.set("principal", { type: "user", user: authUser });
    } catch (error) {
      const failure = describeUserAccessTokenFailure(error);
      const authFailureMeta = {
        auth_failure_reason: failure.reason,
        ...(failure.claim ? { auth_failure_claim: failure.claim } : {}),
        http_method: c.req.method,
      };

      if (failure.reason === "jwt_expired") {
        logger.debug("User access token verification failed", authFailureMeta);
      } else if (
        failure.reason === "jwks_timeout" ||
        failure.reason === "jwks_unavailable" ||
        failure.reason === "jwks_invalid" ||
        failure.reason === "jwt_signing_key_not_found" ||
        failure.reason === "jwt_signing_key_ambiguous"
      ) {
        logger.warn("User access token verification failed", authFailureMeta);
      } else {
        logger.info("User access token verification failed", authFailureMeta);
      }
      recordAuthTrace(trace.getActiveSpan(), {
        credentialPresent: true,
        principalType: "anonymous",
        outcome: "rejected",
        failureCategory: "invalid_user_token",
      });
      return c.json({ message: "unauthorized" }, 401);
    }

    const authUser = c.get("authUser");
    if (authUser && await isAccountDeactivated(authUser.uuid)) return accountDeactivated(c, "user");

    recordAuthTrace(trace.getActiveSpan(), {
      credentialPresent: true,
      principalType: "user",
      outcome: "authenticated",
    });
  } else {
    recordAuthTrace(trace.getActiveSpan(), {
      credentialPresent: false,
      principalType: "anonymous",
      outcome: "anonymous",
    });
  }

  await next();
});

app.use(resolveRequestSourceTurn);

app.route("/", router);

app.notFound((c) => c.json({ message: "not found" }, 404));

app.onError(handleApiError);

// ── Start server ─────────────────────────────────────────────────────────────

const port = Number(process.env.PORT ?? 8787);
assertRequiredConfig();
configureBillingRuntime({
  config,
  redis: (await import("./redis.js")).redisCommandClient,
});
await assertBillingProviderAvailable();
const server = serve({
  fetch: app.fetch,
  port,
  serverOptions: {
    requestTimeout: 0,
    keepAliveTimeout: 75_000,
  },
});
server.setTimeout(0);
startMigrationRecovery();
// Runs a machine never picks up end even when it never syncs again.
setInterval(() => {
  void expireMachineRuns().catch((error) => logger.warn("[Machines] failed to expire runs", { error }));
}, 60_000).unref();
logger.info(`@cohub/api listening on :${port}`);
