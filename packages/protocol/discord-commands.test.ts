import assert from "node:assert/strict";
import { test } from "node:test";
import { discordApplicationCommands, discordCommandsSchema } from "./src/gateway/discord-commands.js";

const imagine = { name: "imagine", description: "Generate an image" };

test("a bot registers declared commands, and built-ins it does not replace only while a channel opens Chats", () => {
  const names = (channels: Parameters<typeof discordApplicationCommands>[0]) => discordApplicationCommands(channels).map((command) => command.name);
  const hooksOnly = { config: { inbound: { chat: false }, commands: [imagine, { name: "help", description: "Our help" }] } };
  assert.deepEqual(names([hooksOnly]), ["help", "imagine"]);
  assert.deepEqual(names([hooksOnly, { config: null }]), ["new", "status", "model", "models", "help", "imagine"]);
});

test("a localized message command can share a slash command's name", () => {
  const commands = discordCommandsSchema.parse([imagine, { type: "message", name: "imagine", nameLocalizations: { fr: "Imaginer" } }]);
  const bodies = discordApplicationCommands([{ config: { commands, inbound: { chat: false } } }]);
  assert.deepEqual(bodies.map(({ type }) => type), [1, 3]);
  assert.deepEqual(bodies[1], { type: 3, name: "imagine", name_localizations: { fr: "Imaginer" }, default_member_permissions: null });
});

test("declarations Discord would reject fail validation", () => {
  const refused = (commands: unknown) => !discordCommandsSchema.safeParse(commands).success;
  assert.ok(refused([{ name: "Imagine", description: "x" }]));
  assert.ok(refused([imagine, imagine]));
  assert.ok(refused([{ ...imagine, options: [{ name: "a", type: "string" }, { name: "b", type: "string", required: true }] }]));
  assert.ok(refused([{ ...imagine, options: ["a", "b", "c"].map((name) => ({ name, type: "string" })) }]));
});
