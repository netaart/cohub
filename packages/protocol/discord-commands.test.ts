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

test("declarations Discord would reject fail validation", () => {
  const refused = (commands: unknown) => !discordCommandsSchema.safeParse(commands).success;
  assert.ok(refused([{ name: "Imagine", description: "x" }]));
  assert.ok(refused([imagine, imagine]));
  assert.ok(refused([{ ...imagine, options: [{ name: "a", type: "string" }, { name: "b", type: "string", required: true }] }]));
  assert.ok(refused([{ ...imagine, options: ["a", "b", "c"].map((name) => ({ name, type: "string" })) }]));
});
