import { CONNECTION_ERROR_CODES as CODES } from "@cohub/protocol";
import { downloadOf, ServiceResponseError, type ConnectorContext } from "../connector.js";
import { ConnectionError } from "../errors.js";

export type Repository = { id: number; full_name: string; owner: { id: number }; private: boolean; default_branch: string; html_url: string; description: string | null };
export const denied = () => new ConnectionError(403, CODES.accessDenied, "Repository outside this GitHub connection or Space scope");

export async function request(context: ConnectorContext, path: string, method = "GET", body?: unknown) {
  const response = await context.fetch(`https://api.github.com${path}`, {
    method, redirect: "manual", signal: context.signal,
    headers: {
      Authorization: `Bearer ${context.accessToken}`, Accept: "application/vnd.github+json",
      "User-Agent": "Cohub", "X-GitHub-Api-Version": "2022-11-28",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.ok || response.status === 302) return response;
  const retry = Number(response.headers.get("retry-after")) || Math.ceil(Number(response.headers.get("x-ratelimit-reset")) - Date.now() / 1000);
  const limited = response.status === 429 || (response.status === 403 && (response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0"));
  const info = await response.json().catch(() => null) as { message?: string } | null;
  const message = info?.message ?? `GitHub returned ${response.status}`;
  if (response.status === 301) throw new ConnectionError(400, CODES.inputInvalid, "GitHub resource moved. Check the current repository owner and name.");
  if ([400, 409, 422].includes(response.status)) throw new ConnectionError(400, CODES.inputInvalid, message);
  if (response.status === 404) throw new ConnectionError(404, CODES.notFound, "GitHub resource not found or not accessible to this installation");
  throw new ServiceResponseError(limited ? 429 : response.status, message, null, limited && retry > 0 ? retry : undefined);
}

export async function github<T = unknown>(context: ConnectorContext, path: string, method?: string, body?: unknown): Promise<T> {
  const response = await request(context, path, method, body);
  if (response.status === 302) throw denied();
  return (response.status === 204 ? { ok: true } : await response.json()) as T;
}

export async function download(context: ConnectorContext, path: string, name: string) {
  const response = await request(context, path);
  if (response.status !== 302) return downloadOf(response, name);
  const url = new URL(response.headers.get("location") ?? "");
  if (url.protocol !== "https:" || ![".githubusercontent.com", ".blob.core.windows.net", ".actions.githubusercontent.com"].some((suffix) => url.hostname.endsWith(suffix))) throw denied();
  const file = await context.fetch(url, { signal: context.signal, redirect: "error" });
  if (!file.ok) throw new ServiceResponseError(502, "GitHub download expired or unavailable", null);
  return downloadOf(file, name);
}

export function inScope(context: ConnectorContext, repo: string) {
  const name = repo.toLowerCase();
  const owner = name.split("/")[0] ?? "";
  if (owner !== context.settings.owner?.toLowerCase()) return false;
  if (context.channelScope?.includes(name)) return true;
  if (context.excludedRepositories?.includes(name)) return false;
  if (context.channelScope) return context.channelScope.includes(owner);
  return !context.excludedRepositories?.includes(owner);
}

export async function repository(context: ConnectorContext, repo: string) {
  if (!inScope(context, repo)) throw denied();
  const result = await github<Repository>(context, `/repos/${repo}`);
  if (String(result.owner.id) !== context.settings.ownerId || result.full_name.toLowerCase() !== repo.toLowerCase()) throw denied();
  return result;
}

export async function repositories(context: ConnectorContext, page: number, limit: number) {
  const result = await github<{ repositories: Repository[]; total_count: number }>(context,
    `/user/installations/${context.settings.installationId}/repositories?page=${page}&per_page=${limit}`);
  return {
    repositories: result.repositories.filter((repo) => inScope(context, repo.full_name)),
    nextPage: page * limit < result.total_count ? page + 1 : null,
  };
}
