import * as z from "zod";
import { CONNECTION_EVENT_DATA_MAX_CHARS } from "../space-hooks.js";
import { GATEWAY_CHANNEL_COMMAND_SPECS } from "./commands.js";
import type { ChannelConfig, DiscordChannelConfig, DiscordCommand, DiscordCommandOptionType } from "./types.js";

export const DISCORD_COMMANDS_MAX = 100;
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

function textLengthOf(command: DiscordCommand) {
  let length = command.name.length + command.description.length;
  for (const option of command.options ?? []) {
    length += option.name.length + (option.description ?? option.name).length;
    for (const choice of option.choices ?? []) length += typeof choice === "object" ? choice.name.length + String(choice.value).length : 2 * String(choice).length;
  }
  return length;
}

const commandSchema = z.strictObject({
  name,
  description,
  options: z.array(optionSchema).max(25).optional(),
  ephemeral: z.boolean().optional(),
  adminOnly: z.boolean().optional(),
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

export const discordCommandsSchema: z.ZodType<DiscordCommand[]> = z.array(commandSchema).max(DISCORD_COMMANDS_MAX).superRefine((commands, ctx) => {
  const names = commands.map((command) => command.name);
  const repeated = names.find((value, index) => names.indexOf(value) !== index);
  if (repeated) ctx.addIssue({ code: "custom", message: `/${repeated} is declared twice` });
});

export function discordCommandBody(command: DiscordCommand) {
  return {
    type: 1,
    name: command.name,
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
    default_member_permissions: command.adminOnly ? "0" : null,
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
    for (const command of discordCommandsOf(channel.config)) if (!declared.has(command.name)) declared.set(command.name, command);
  }
  const chat = channels.some((channel) => channel.config?.inbound?.chat !== false);
  const builtins = chat ? BUILTIN_COMMANDS.filter((command) => !declared.has(command.name)) : [];
  const custom = [...declared.values()].sort((a, b) => a.name.localeCompare(b.name));
  return [...builtins, ...custom].map(discordCommandBody);
}
