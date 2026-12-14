import { createSecretBox } from "@cohub/core/security";
import { config } from "./config.js";

// Bind playback and download links to one file version, not a Space-wide preview session.
const tickets = createSecretBox(config.appEncryptionKey, "local-file-stream");
type Ticket = { path: string; version: string; expiresAt: number };

export function localFileUrls(spaceId: string, path: string, version: string) {
  const expiresAt = Date.now() + 2 * 60 * 60 * 1000;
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
