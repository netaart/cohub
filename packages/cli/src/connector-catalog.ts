import { capabilityAccess, capabilityLevels, type Connection, type Connector, type ConnectorAccessLevel, type ConnectorAction, scopesForAccess } from "@neta-art/cohub";

type Schema = {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  description?: string;
  default?: unknown;
};

const capabilitiesOf = (connector: Connector) => connector.capabilities ?? [];

const FILE_MARKS = { upload: "takes --file", download: "saves to --output" } as const;

export function summaryOf(description: string): string {
  return description.match(/^.*?[.!?。](?=\s|$)/s)?.[0] ?? description;
}

function typeOf(schema: Schema): string {
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if ("const" in schema) return JSON.stringify(schema.const);
  const union = schema.anyOf ?? schema.oneOf;
  if (union) return union.map(typeOf).join(" | ");
  if (schema.type === "array") return `${typeOf(schema.items ?? {})}[]`;
  if (schema.properties) {
    const required = schema.required ?? [];
    return `{ ${Object.entries(schema.properties).map(([key, value]) => `${key}${required.includes(key) ? "" : "?"}: ${typeOf(value)}`).join("; ")} }`;
  }
  const type = Array.isArray(schema.type) ? schema.type.join(" | ") : schema.type ?? "any";
  return schema.format ? `${type} (${schema.format})` : type;
}

function marks(action: ConnectorAction): string {
  return [action.effect, action.ownerOnly ? "owner only" : null, action.file ? FILE_MARKS[action.file] : null].filter(Boolean).join(" · ");
}

export function formatConnectors(connectors: Connector[]): string[] {
  return connectors.map((item) => {
    const counts = [`${item.actions.length} actions`, item.events.length ? `${item.events.length} events` : null].filter(Boolean).join(", ");
    return `  ${item.id} · ${item.name} · ${counts}${item.available ? "" : " · not available on this server"}`;
  });
}

export function formatCatalog(connector: Connector): string[] {
  const width = Math.max(0, ...connector.actions.map((action) => action.name.length));
  const lines = [`  ${connector.name} (${connector.id})${connector.available ? "" : " · not available on this server"}`];
  for (const action of connector.actions) {
    lines.push(`    ${action.name.padEnd(width)}  ${marks(action)} — ${summaryOf(action.description)}`);
  }
  if (capabilitiesOf(connector).length > 0) {
    const verb = connector.connect === "oauth" ? "Grant with --access" : "Turn on in the app";
    lines.push("", `  ${verb}:`);
    for (const capability of capabilitiesOf(connector)) lines.push(`    ${capability.id}:${capabilityLevels(capability).join("|")}`);
  }
  if (connector.events.length > 0) {
    lines.push("", "  Events a Space hears on it:");
    for (const event of connector.events) lines.push(`    ${event.type} — ${summaryOf(event.description)}`);
  }
  return lines;
}

export function formatAction(connector: Connector, action: ConnectorAction): string[] {
  const schema = action.input as Schema;
  const required = schema.required ?? [];
  const lines = [`  ${connector.id} ${action.name} · ${marks(action)}`, `  ${action.description}`];
  if (action.scopes.length) lines.push(`  Needs: ${action.scopes.join(", ")}`);
  const properties = Object.entries(schema.properties ?? {});
  lines.push("", properties.length ? "  Input:" : "  Input: none");
  for (const [key, value] of properties) {
    const extra = [value.description, value.default === undefined ? null : `default ${JSON.stringify(value.default)}`].filter(Boolean).join("; ");
    lines.push(`    ${key}${required.includes(key) ? "" : "?"}: ${typeOf(value)}${extra ? ` — ${extra}` : ""}`);
  }
  return lines;
}

export function accessScopes(connector: Connector, specs: readonly string[]): string[] {
  const access: Record<string, ConnectorAccessLevel> = {};
  for (const spec of specs) {
    const [id = "", level] = spec.split(":");
    const capability = capabilitiesOf(connector).find((item) => item.id === id);
    const levels = capability ? capabilityLevels(capability) : [];
    const chosen = level ?? levels[0];
    if (!capability || !levels.includes(chosen as ConnectorAccessLevel)) {
      const known = capabilitiesOf(connector).map((item) => `${item.id}:${capabilityLevels(item).join("|")}`).join(", ");
      throw new Error(`Unknown access "${spec}" for ${connector.id}. Use one of: ${known || "none (use --scope)"}`);
    }
    access[id] = chosen as ConnectorAccessLevel;
  }
  return scopesForAccess(capabilitiesOf(connector), access);
}

export function formatAccess(connector: Connector, connection: Pick<Connection, "scopes">): string | null {
  if (capabilitiesOf(connector).length === 0) return null;
  const parts = capabilitiesOf(connector).map((capability) => `${capability.id}:${capabilityAccess(capability, connection.scopes) ?? "off"}`);
  return parts.join(" ");
}
