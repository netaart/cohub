import { SPACE_ENV_SECRET_MIN_LENGTH } from "@cohub/protocol/sandbox";

export type SecretRedactor = {
  redact(text: string): string;
  stream(): RedactionStream;
};

export type RedactionStream = {
  push(chunk: string): string;
  flush(): string;
};

const PREFIX_LENGTH = SPACE_ENV_SECRET_MIN_LENGTH;

function urlPasswords(text: string): string[] {
  const password = URL.parse(text)?.password;
  if (!password) return [];
  try {
    return [password, decodeURIComponent(password)];
  } catch {
    return [password];
  }
}

function secretPatterns(value: string): string[] {
  const parts = [value, ...value.split("\n")];
  return [...parts, ...parts.flatMap(urlPasswords)].map((text) => text.trim()).filter((text) => text.length >= PREFIX_LENGTH);
}

const PASSTHROUGH: SecretRedactor = {
  redact: (text) => text,
  stream: () => ({ push: (chunk) => chunk, flush: () => "" }),
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

type Scan = { output: string; held: string };

export function createSecretRedactor(input: { secrets?: Readonly<Record<string, string>> | null; token?: string | null }): SecretRedactor {
  const labels = new Map<string, string>();
  if (input.token && input.token.length >= PREFIX_LENGTH) labels.set(input.token, "[REDACTED_TOKEN]");
  for (const [name, value] of Object.entries(input.secrets ?? {})) {
    for (const pattern of secretPatterns(value)) {
      if (!labels.has(pattern)) labels.set(pattern, `[REDACTED:${name}]`);
    }
  }
  if (labels.size === 0) return PASSTHROUGH;

  const byPrefix = new Map<string, string[]>();
  for (const pattern of [...labels.keys()].sort((a, b) => b.length - a.length)) {
    const prefix = pattern.slice(0, PREFIX_LENGTH);
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), pattern]);
  }
  const candidates = new RegExp([...byPrefix.keys()].map(escapeRegExp).join("|"), "g");
  const prefixes = [...byPrefix.keys()];

  const isProperPrefixAt = (text: string, at: number, pattern: string) => {
    const length = text.length - at;
    return length < pattern.length && pattern.startsWith(text.slice(at));
  };

  const scan = (text: string, final: boolean): Scan => {
    let output = "";
    let last = 0;
    candidates.lastIndex = 0;
    for (let match = candidates.exec(text); match; match = candidates.exec(text)) {
      const at = match.index;
      const patterns = byPrefix.get(match[0]) ?? [];
      const secret = patterns.find((pattern) => text.startsWith(pattern, at));
      if (!final && patterns.some((pattern) => pattern.length > (secret?.length ?? 0) && isProperPrefixAt(text, at, pattern))) {
        return { output: output + text.slice(last, at), held: text.slice(at) };
      }
      if (secret) {
        output += text.slice(last, at) + labels.get(secret);
        last = at + secret.length;
        candidates.lastIndex = last;
        continue;
      }
      candidates.lastIndex = at + 1;
    }
    if (!final) {
      for (let at = Math.max(last, text.length - PREFIX_LENGTH + 1); at < text.length; at++) {
        const tail = text.slice(at);
        if (prefixes.some((prefix) => prefix.startsWith(tail))) return { output: output + text.slice(last, at), held: tail };
      }
    }
    return { output: output + text.slice(last), held: "" };
  };

  return {
    redact: (text) => scan(text, true).output,
    stream() {
      let pending = "";
      return {
        push(chunk) {
          const { output, held } = scan(pending + chunk, false);
          pending = held;
          return output;
        },
        flush() {
          const { output } = scan(pending, true);
          pending = "";
          return output;
        },
      };
    },
  };
}
