import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COHUB_SOURCE_HEADER,
  COHUB_SOURCE_HEADER_NAMES,
  hasRequestSourceIdentity,
  isRequestSourceEmpty,
  mergeRequestSourceIntoMeta,
  normalizeRequestSource,
  parseRequestSourceFromHeaders,
  readRequestSourceFromEnv,
  requestSourceToHeaders,
  resolveRequestSourceChannel,
} from "./dist/provenance.js";

const SPACE = "11111111-1111-1111-1111-111111111111";
const SESSION = "22222222-2222-2222-2222-222222222222";
const CLIENT = "abc123def456abc789def012";

test("via-only is a valid channel source", () => {
  assert.deepEqual(normalizeRequestSource({ via: "cli" }), { via: "cli" });
  assert.equal(isRequestSourceEmpty({ via: "cli" }), false);
  assert.equal(hasRequestSourceIdentity({ via: "cli" }), false);
  assert.equal(resolveRequestSourceChannel({ via: "cli" }), "cli");
  assert.equal(resolveRequestSourceChannel(null), "public_api");
  // Control chars stripped; length capped.
  assert.deepEqual(normalizeRequestSource({ via: "cli\r\n" }), { via: "cli" });
  assert.equal(
    normalizeRequestSource({ via: `x${"a".repeat(100)}` })?.via?.length,
    64,
  );
});

test("normalizeRequestSource keeps valid fields and drops junk", () => {
  assert.deepEqual(
    normalizeRequestSource({
      spaceId: SPACE,
      sessionId: "nope",
      via: "cli",
      extra: 1,
    }),
    { spaceId: SPACE, via: "cli" },
  );
  assert.equal(normalizeRequestSource(null), null);
  assert.equal(normalizeRequestSource({}), null);
  assert.equal(
    normalizeRequestSource({ sandboxVersion: `v${"x".repeat(200)}` })?.sandboxVersion?.length,
    128,
  );
  assert.equal(normalizeRequestSource({ clientId: "short" })?.clientId, undefined);
  assert.equal(normalizeRequestSource({ clientId: "has space here!!" })?.clientId, undefined);
  assert.equal(normalizeRequestSource({ clientId: "a".repeat(65) })?.clientId, undefined);
});

test("headers round-trip every field under declared names, which CORS allowlists derive from", () => {
  const viaOnly = requestSourceToHeaders({ via: "web" });
  assert.deepEqual(viaOnly, { [COHUB_SOURCE_HEADER.via]: "web" });
  const map = new Map(Object.entries(viaOnly));
  assert.deepEqual(
    parseRequestSourceFromHeaders((name) => map.get(name) ?? null),
    { via: "web" },
  );

  for (const [source, header, value] of [
    [{ sandboxVersion: "cohub-sandbox:sha-abc123", via: "cli" }, COHUB_SOURCE_HEADER.sandboxVersion, "cohub-sandbox:sha-abc123"],
    [{ clientId: CLIENT, via: "web" }, COHUB_SOURCE_HEADER.client, CLIENT],
    [{ product: "neta-studio", platform: "ios", via: "web" }, COHUB_SOURCE_HEADER.product, "neta-studio"],
  ] as const) {
    const headers = requestSourceToHeaders(source);
    assert.equal(headers[header], value);
    assert.deepEqual(parseRequestSourceFromHeaders((name) => headers[name] ?? null), source);
  }

  const headers = requestSourceToHeaders({
    spaceId: SPACE,
    sessionId: SESSION,
    turnId: SPACE,
    toolCallId: SESSION,
    clientId: CLIENT,
    sandboxVersion: "cohub-sandbox:sha-abc123",
    via: "web",
    product: "neta-studio",
    platform: "ios",
  });
  for (const name of Object.keys(headers)) {
    assert.ok(COHUB_SOURCE_HEADER_NAMES.includes(name), `${name} is not declared`);
  }
  assert.equal(Object.keys(headers).length, COHUB_SOURCE_HEADER_NAMES.length);
});

test("readRequestSourceFromEnv applies default via and prefers the Cohub sandbox version over the legacy one", () => {
  assert.deepEqual(readRequestSourceFromEnv({}, { via: "cli" }), { via: "cli" });
  assert.deepEqual(
    readRequestSourceFromEnv(
      { COHUB_SPACE_ID: SPACE, IMAGE_VERSION: "cohub-sandbox:sha-abc123" },
      { via: "cli" },
    ),
    { spaceId: SPACE, sandboxVersion: "cohub-sandbox:sha-abc123", via: "cli" },
  );
  assert.equal(readRequestSourceFromEnv({ COHUB_SPACE_ID: "not-a-uuid" }), null);
  assert.deepEqual(
    readRequestSourceFromEnv({ COHUB_SOURCE_CLIENT_ID: CLIENT }, { via: "cli" }),
    { clientId: CLIENT, via: "cli" },
  );
  assert.deepEqual(
    readRequestSourceFromEnv({ IMAGE_VERSION: "cohub-sandbox:legacy" }),
    { sandboxVersion: "cohub-sandbox:legacy" },
  );
  assert.deepEqual(
    readRequestSourceFromEnv({
      COHUB_SANDBOX_VERSION: "cohub-sandbox:current",
      IMAGE_VERSION: "cohub-sandbox:legacy",
    }),
    { sandboxVersion: "cohub-sandbox:current" },
  );
  assert.deepEqual(
    readRequestSourceFromEnv({
      COHUB_SANDBOX_VERSION: "  ",
      IMAGE_VERSION: "cohub-sandbox:legacy",
    }),
    { sandboxVersion: "cohub-sandbox:legacy" },
  );
  assert.deepEqual(
    readRequestSourceFromEnv({
      COHUB_SOURCE_PRODUCT: " Neta-Studio ",
      COHUB_SOURCE_PLATFORM: "iOS",
    }),
    { product: "neta-studio", platform: "ios" },
  );
});

test("mergeRequestSourceIntoMeta stores identity only", () => {
  const withIdentity = mergeRequestSourceIntoMeta(
    { presentation: { hideCohubBar: true }, source: { spaceId: SESSION, via: "api" } },
    { spaceId: SPACE, via: "cli" },
  );
  assert.deepEqual(withIdentity, {
    presentation: { hideCohubBar: true },
    source: { spaceId: SPACE, via: "cli" },
  });

  const viaOnly = mergeRequestSourceIntoMeta(
    { presentation: { hideCohubBar: true }, source: { spaceId: SESSION } },
    { via: "cli" },
  );
  assert.deepEqual(viaOnly, { presentation: { hideCohubBar: true } });

  assert.deepEqual(
    mergeRequestSourceIntoMeta(
      { note: "ship it", source: { spaceId: SESSION } },
      { spaceId: SPACE, via: "cli" },
    ),
    { note: "ship it", source: { spaceId: SPACE, via: "cli" } },
  );

  // A web request with only a client id must still be recorded under meta.source,
  // otherwise the agent cannot address the tab that started the turn.
  assert.deepEqual(normalizeRequestSource({ clientId: CLIENT, via: "web" }), {
    clientId: CLIENT,
    via: "web",
  });
  assert.equal(hasRequestSourceIdentity({ clientId: CLIENT, via: "web" }), true);
  assert.deepEqual(
    mergeRequestSourceIntoMeta({ note: "x" }, { clientId: CLIENT, via: "web" }),
    { note: "x", source: { clientId: CLIENT, via: "web" } },
  );
  assert.deepEqual(
    normalizeRequestSource({ product: " Neta-Studio ", platform: "bad space" }),
    { product: "neta-studio" },
  );
  assert.equal(normalizeRequestSource({ product: "prototype", platform: "constructor" }), null);
  assert.equal(hasRequestSourceIdentity({ product: "neta-studio", platform: "ios", via: "web" }), false);
  assert.deepEqual(
    mergeRequestSourceIntoMeta({ note: "x" }, { product: "neta-studio", platform: "ios", via: "web" }),
    { note: "x", source: { product: "neta-studio", platform: "ios", via: "web" } },
  );
});
