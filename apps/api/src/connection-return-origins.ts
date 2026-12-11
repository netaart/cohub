const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function parseOrigin(value: string, variable: string): URL {
  const url = /^https?:\/\/[^/?#@\\\s]+\/*$/i.test(value) ? URL.parse(value) : null;
  if (!url) throw new Error(`${variable} must contain only HTTP(S) origins`);
  return url;
}

export function parseConnectionReturnOrigins(webOrigin: string, extras: readonly string[], env: "dev" | "prod") {
  const web = parseOrigin(webOrigin, "WEB_ORIGIN");
  if (web.hostname.includes("*")) throw new Error("WEB_ORIGIN must be an exact origin");

  const exact = new Set([web.origin]);
  const wildcardSuffixes = new Set<string>();
  for (const value of extras) {
    const url = parseOrigin(value, "CONNECTION_RETURN_ORIGINS");
    if (!url.hostname.includes("*")) {
      exact.add(url.origin);
      continue;
    }
    if (env === "prod") throw new Error("CONNECTION_RETURN_ORIGINS does not allow wildcards in production");
    const suffix = url.hostname.slice(2);
    if (
      !/^https:\/\/\*\./i.test(value) || url.port ||
      !suffix.includes(".") || !suffix.split(".").every((label) => dnsLabel.test(label))
    ) {
      throw new Error("CONNECTION_RETURN_ORIGINS wildcards must use https://*.example.com with the default HTTPS port");
    }
    wildcardSuffixes.add(suffix);
  }

  return {
    defaultOrigin: web.origin,
    allows(url: URL): boolean {
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return false;
      if (exact.has(url.origin)) return true;
      if (url.protocol !== "https:" || url.port) return false;
      const dot = url.hostname.indexOf(".");
      return dot > 0 && wildcardSuffixes.has(url.hostname.slice(dot + 1)) && dnsLabel.test(url.hostname.slice(0, dot));
    },
  };
}
