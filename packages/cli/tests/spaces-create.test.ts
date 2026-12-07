import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CohubHttpClient,
  CreateSpaceInput,
  SpaceCreateResponse,
} from "@neta-art/cohub";
import { Command } from "commander";
import { registerSpaceCreate } from "../src/commands/spaces.js";

test("spaces create combines --checkpoint with sandbox config", async () => {
  let receivedInput: CreateSpaceInput | undefined;
  const response = {
    space: { id: "space-1", name: "Forked space" },
    taskRunId: "task-1",
  } as unknown as SpaceCreateResponse;
  const client = {
    spaces: {
      create: async (input: CreateSpaceInput) => {
        receivedInput = input;
        return response;
      },
    },
  } as unknown as CohubHttpClient;
  const program = new Command("cohub");
  const spaces = program.command("spaces");
  registerSpaceCreate(spaces, {
    createClient: () => client,
  });

  const logs: string[] = [];
  const originalLog = console.log;
  console.log = (...values: unknown[]) => {
    logs.push(values.join(" "));
  };
  try {
    await program.parseAsync([
      "node",
      "cohub",
      "spaces",
      "create",
      "--name",
      "Forked space",
      "--description",
      "Continue from a save",
      "--checkpoint",
      "  checkpoint-1  ",
      "--auto-destroy",
      "idle",
      "--idle-ttl",
      "3600",
      "--spec",
      "boost",
      "--image",
      "game",
    ]);
  } finally {
    console.log = originalLog;
  }

  assert.deepEqual(receivedInput, {
    name: "Forked space",
    description: "Continue from a save",
    bootstrapSource: {
      type: "checkpoint",
      checkpointId: "checkpoint-1",
    },
    config: {
      sandbox: {
        autoDestroy: { mode: "idle", ttlSeconds: 3600 },
        spec: "boost",
        image: "game",
      },
    },
  });
  assert.match(logs.join("\n"), /task-1/);
});
