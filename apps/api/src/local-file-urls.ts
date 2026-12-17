import { createSecretBox } from "@cohub/core/security";
import { relayFilesUrl, signRelayToken } from "@cohub/sandbox-client";
import { config } from "./config.js";

// Bind playback and download links to one file version, not a Space-wide preview session.
const tickets = createSecretBox(config.appEncryptionKey, "local-file-stream");
type Ticket = { path: string; version: string; expiresAt: number };
const LINK_TTL_SECONDS = 2 * 60 * 60;

export type LocalFileUrls = { url: string; downloadUrl: string; urlExpiresAt: number };

/** A machine serves its files through the relay, so links go there and the bytes skip the API. */
export function localFileUrls(spaceId: string, path: string, version: string, machineId?: string | null): LocalFileUrls {
  if (machineId && config.relay) {
    const { token, expiresAt } = signRelayToken(config.relay.secret, {
      kind: "peer", sub: "link", mid: machineId, space: spaceId, scope: ["files:read"], path, version,
    }, LINK_TTL_SECONDS);
    const url = relayFilesUrl(config.relay.url, spaceId);
    url.searchParams.set("path", path);
    url.searchParams.set("token", token);
    return { url: url.toString(), downloadUrl: `${url}&download=1`, urlExpiresAt: expiresAt };
  }
  const expiresAt = Date.now() + LINK_TTL_SECONDS * 1000;
  const ticket = tickets.seal(JSON.stringify({ path, version, expiresAt } satisfies Ticket), spaceId);
  const url = `${config.apiOrigin}/api/spaces/${spaceId}/fs/stream?ticket=${ticket}`;
  return { url, downloadUrl: `${url}&download=1`, urlExpiresAt: expiresAt };
}

export function readLocalFileTicket(spaceId: string, ticket: string): Ticket | null {
  try {
    const file = JSON.parse(tickets.open(ticket, spaceId)) as Ticket;
    return file.expiresAt > Date.now() ? file : null;
  } catch {
    return null;
  }
}
