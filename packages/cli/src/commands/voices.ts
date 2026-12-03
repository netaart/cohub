import { open, readFile } from "node:fs/promises";
import {
  assertGenerationRequestAllowedByPolicy,
  INWORLD_VOICE_MODEL,
  parseGenerationPolicyFromEnv,
} from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { handleHttp, ok } from "../output.js";
import { resolveSpace } from "../space.js";

async function readReceipt(path: string): Promise<string> {
  const text = await readFile(path, "utf8").catch(() => {
    throw new Error("Could not read the voice receipt file.");
  });
  let file: { receipt?: unknown } | null;
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new Error("Expected a JSON receipt file from `cohub voices design`.");
  }
  if (typeof file?.receipt !== "string" || !file.receipt) {
    throw new Error("Expected a receipt file from `cohub voices design`.");
  }
  return file.receipt;
}

export function registerVoices(program: Command): void {
  const voices = program.command("voices").description("Design and manage Inworld voices");

  voices.command("design")
    .description("Design one original voice and save its ID and receipt to a private file")
    .requiredOption("--prompt <text>", "English description of the voice")
    .requiredOption("--preview-text <text>", "Short script for the voice design")
    .option("--language <locale>", "Voice language, e.g. en-US")
    .requiredOption("-o, --out <path>", "New local JSON file for the ID and receipt")
    .action(async (opts: { prompt: string; previewText: string; language?: string; out: string }) => {
      try {
        assertGenerationRequestAllowedByPolicy({
          policy: parseGenerationPolicyFromEnv(process.env),
          model: INWORLD_VOICE_MODEL,
        });
        const spaceId = await resolveSpace(program, { home: true });
        const file = await open(opts.out, "wx", 0o600);
        try {
          const voice = await createClient().generations.designVoice({
            spaceId, prompt: opts.prompt, previewText: opts.previewText, language: opts.language,
          });
          await file.writeFile(`${JSON.stringify(voice, null, 2)}\n`);
        } finally {
          await file.close();
        }
        ok("Draft designed. Keep the receipt file private; use it to publish or delete the draft.");
      } catch (error) {
        handleHttp(error);
      }
    });

  for (const operation of ["publish", "delete"] as const) {
    voices.command(operation)
      .description(operation === "publish" ? "Publish the draft for speech synthesis" : "Remove a draft or published voice")
      .requiredOption("--receipt <path>", "Local receipt file from `cohub voices design`")
      .action(async (opts: { receipt: string }) => {
        try {
          const receipt = await readReceipt(opts.receipt);
          const spaceId = await resolveSpace(program, { home: true });
          const api = createClient().generations;
          if (operation === "publish") {
            await api.publishVoice({ spaceId, receipt });
            ok("Voice published. Use the voiceId from the receipt file with `cohub generate`.");
          } else {
            const { alreadyAbsent } = await api.deleteVoice({ spaceId, receipt });
            ok(alreadyAbsent ? "Voice was already absent." : "Voice deleted.");
          }
        } catch (error) {
          handleHttp(error);
        }
      });
  }
}
