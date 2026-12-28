import * as z from "zod";
import { CONNECTION_EVENT_DATA_MAX_CHARS } from "../space-hooks.js";
import { GATEWAY_CHANNEL_COMMAND_SPECS } from "./commands.js";
import type { ChannelConfig, DiscordChannelConfig, DiscordChatCommand, DiscordCommand, DiscordCommandOptionType } from "./types.js";

export const DISCORD_COMMANDS_MAX = 100;
const MESSAGE_COMMANDS_MAX = 5;
const locale = z.enum([
  "bg", "cs", "da", "de", "el", "en-GB", "en-US", "es-419", "es-ES", "fi", "fr", "hi", "hr", "hu", "id", "it",
  "ja", "ko", "lt", "nl", "no", "pl", "pt-BR", "ro", "ru", "sv-SE", "th", "tr", "uk", "vi", "zh-CN", "zh-TW",
]);
const COMMAND_TEXT_MAX = 4000;
const STRING_OPTIONS_MAX = CONNECTION_EVENT_DATA_MAX_CHARS - 4000;
const STRING_OPTION_DEFAULT_MAX = 6000;

const OPTION_TYPES = { string: 3, integer: 4, boolean: 5, user: 6, channel: 7, role: 8, number: 10, attachment: 11 } satisfies Record<DiscordCommandOptionType, number>;
const RANGED: readonly DiscordCommandOptionType[] = ["string", "integer", "number"];

const name = z.string().regex(/^[-_\p{Ll}\p{Lo}\p{N}]{1,32}$/u, "use 1-32 lowercase letters, digits, - or _");
const description = z.string().trim().min(1).max(100);
const choiceValue = z.union([z.string().min(1).max(100), z.number()]);

const optionSchema = z.strictObject({
  name,
  description: description.optional(),
  type: z.enum(Object.keys(OPTION_TYPES) as [DiscordCommandOptionType, ...DiscordCommandOptionType[]]),
  required: z.boolean().optional(),
  choices: z.array(z.union([choiceValue, z.strictObject({ name: description, value: choiceValue })])).min(1).max(25).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
}).superRefine((option, ctx) => {
  const ranged = RANGED.includes(option.type);
  if (option.choices && !ranged) ctx.addIssue({ code: "custom", message: `${option.type} options take no choices` });
  if ((option.min !== undefined || option.max !== undefined) && !ranged) ctx.addIssue({ code: "custom", message: `${option.type} options take no min or max` });
  if (option.min !== undefined && option.max !== undefined && option.min > option.max) ctx.addIssue({ code: "custom", message: "min is above max" });
  if (option.type === "string" && [option.min, option.max].some((bound) => bound !== undefined && (!Number.isInteger(bound) || bound < 0 || bound > 6000))) {
    ctx.addIssue({ code: "custom", message: "string min and max are lengths from 0 to 6000" });
  }
  const fits = (value: string | number) => option.type === "string" ? typeof value === "string" : typeof value === "number" && (option.type === "number" || Number.isInteger(value));
  if (option.choices?.some((choice) => !fits(typeof choice === "object" ? choice.value : choice))) {
    ctx.addIssue({ code: "custom", message: `choices of a ${option.type} option must be ${option.type === "string" ? "strings" : `${option.type}s`}` });
  }
});

function textLengthOf(command: DiscordChatCommand) {
  let length = Math.max(command.name.length, ...Object.values(command.nameLocalizations ?? {}).map((value) => value.length)) + command.description.length;
  for (const option of command.options ?? []) {
    length += option.name.length + (option.description ?? option.name).length;
    for (const choice of option.choices ?? []) length += typeof choice === "object" ? choice.name.length + String(choice.value).length : 2 * String(choice).length;
  }
  return length;
}

const common = { ephemeral: z.boolean().optional(), adminOnly: z.boolean().optional() };
const messageName = z.string().trim().min(1).max(32);
const messageCommand = z.strictObject({
  ...common,
  type: z.literal("message"),
  name: messageName,
  nameLocalizations: z.partialRecord(locale, messageName).optional(),
});

const chatCommand = z.strictObject({
  ...common,
  type: z.literal("chat").optional(),
  name,
  nameLocalizations: z.partialRecord(locale, name).optional(),
  description,
  options: z.array(optionSchema).max(25).optional(),
}).superRefine((command, ctx) => {
  const options = command.options ?? [];
  if (new Set(options.map((option) => option.name)).size !== options.length) ctx.addIssue({ code: "custom", message: `/${command.name} repeats an option name` });
  if (options.some((option, index) => option.required && options.slice(0, index).some((before) => !before.required))) {
    ctx.addIssue({ code: "custom", message: `/${command.name} lists a required option after an optional one` });
  }
  const strings = options.reduce((sum, option) => sum + (option.type === "string" ? option.max ?? STRING_OPTION_DEFAULT_MAX : 0), 0);
  if (strings > STRING_OPTIONS_MAX) ctx.addIssue({ code: "custom", message: `/${command.name} string options can take ${strings} characters together; set max so they stay within ${STRING_OPTIONS_MAX}` });
  if (textLengthOf(command) > COMMAND_TEXT_MAX) ctx.addIssue({ code: "custom", message: `/${command.name} has more text than Discord takes (${COMMAND_TEXT_MAX} characters in names, descriptions and choices)` });
});

export function discordCommandKey(command: Pick<DiscordCommand, "type" | "name">) {
  return `${command.type ?? "chat"}:${command.name}`;
}

export function discordCommandLimitError(commands: readonly { type?: DiscordCommand["type"] | 1 | 3 }[]) {
  const messages = commands.filter(({ type }) => type === "message" || type === 3).length;
  const chats = commands.length - messages;
  if (messages > MESSAGE_COMMANDS_MAX) return `This bot would register ${messages} message commands; Discord takes at most ${MESSAGE_COMMANDS_MAX}`;
  if (chats > DISCORD_COMMANDS_MAX) return `This bot would register ${chats} slash commands; Discord takes at most ${DISCORD_COMMANDS_MAX}`;
}

const commandSchema = z.discriminatedUnion("type", [chatCommand, messageCommand]);
export const discordCommandsSchema: z.ZodType<DiscordCommand[]> = z.array(commandSchema).superRefine((commands, ctx) => {
  const error = discordCommandLimitError(commands);
  if (error) ctx.addIssue({ code: "custom", message: error });
  const keys = new Set<string>();
  for (const command of commands) {
    const key = discordCommandKey(command);
    if (keys.has(key)) {
      ctx.addIssue({ code: "custom", message: `${key} is declared twice` });
      break;
    }
    keys.add(key);
  }
});

export function discordCommandBody(command: DiscordCommand) {
  const localizations = Object.entries(command.nameLocalizations ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const base = {
    name: command.name,
    ...(localizations.length ? { name_localizations: Object.fromEntries(localizations) } : {}),
    default_member_permissions: command.adminOnly ? "0" : null,
  };
  if (command.type === "message") return { ...base, type: 3 as const };
  return {
    ...base,
    type: 1 as const,
    description: command.description,
    options: (command.options ?? []).map((option) => {
      const length = option.type === "string";
      return {
        type: OPTION_TYPES[option.type],
        name: option.name,
        description: option.description ?? option.name,
        required: option.required ?? false,
        ...(option.choices ? { choices: option.choices.map((choice) => typeof choice === "object" ? choice : { name: String(choice), value: choice }) } : {}),
        ...(option.min !== undefined ? { [length ? "min_length" : "min_value"]: option.min } : {}),
        ...(option.max !== undefined ? { [length ? "max_length" : "max_value"]: option.max } : {}),
      };
    }),
  };
}

export type DiscordCommandBody = ReturnType<typeof discordCommandBody>;

const BUILTIN_COMMANDS: DiscordCommand[] = GATEWAY_CHANNEL_COMMAND_SPECS.map((spec) => ({
  name: spec.name,
  description: spec.description,
  ...(spec.name === "model" || spec.name === "models"
    ? { options: [{ name: "model", type: "string" as const, description: "Provider/model ID or default; omit to list models." }] }
    : {}),
}));

export const discordCommandsOf = (config: ChannelConfig | null): DiscordCommand[] => (config as DiscordChannelConfig | null)?.commands ?? [];

export function discordApplicationCommands(channels: readonly { config: ChannelConfig | null }[]): DiscordCommandBody[] {
  const declared = new Map<string, DiscordCommand>();
  for (const channel of channels) {
    for (const command of discordCommandsOf(channel.config)) declared.set(discordCommandKey(command), command);
  }
  const chat = channels.some((channel) => channel.config?.inbound?.chat !== false);
  const builtins = chat ? BUILTIN_COMMANDS.filter((command) => !declared.has(discordCommandKey(command))) : [];
  const custom = [...declared.values()].sort((a, b) => discordCommandKey(a).localeCompare(discordCommandKey(b)));
  return [...builtins, ...custom].map(discordCommandBody);
}
