import type { ContributionQuery } from "./types.js";

export function contributionPath(base: string, options: ContributionQuery & { peerId?: string }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return `${base}/contributions${params.size ? `?${params}` : ""}`;
}
