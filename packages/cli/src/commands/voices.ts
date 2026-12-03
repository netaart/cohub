import { assertGenerationRequestAllowedByPolicy, parseGenerationPolicyFromEnv } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { handleHttp, json, jsonRequested, ok } from "../output.js";

export function registerVoices(program: Command): void {
  const voices = program.command("voices").description("Design and manage shared Inworld voices");

  voices.command("design")
    .description("Design one original voice and return its draft ID and synthesis model")
    .requiredOption("--prompt <text>", "English description of the voice")
    .requiredOption("--preview-text <text>", "Short script for the voice design")
    .option("--language <locale>", "Voice language, e.g. en-US")
    .option("--json", "Output as JSON")
    .action(async (opts: { prompt: string; previewText: string; language?: string; json?: boolean }) => {
      try {
        assertGenerationRequestAllowedByPolicy({
          policy: parseGenerationPolicyFromEnv(process.env),
          model: "inworld-tts-2-flash",
        });
        const voice = await createClient().generations.designVoice({
          prompt: opts.prompt, previewText: opts.previewText, language: opts.language,
        });
        if (jsonRequested(opts)) return json(voice);
        ok(`Draft voice ID: ${voice.voiceId}\n    Synthesis model: ${voice.model}\n    Publish the draft to use it, or discard it. Unpublished drafts cannot be deleted.`);
      } catch (error) {
        handleHttp(error);
      }
    });

  for (const operation of ["publish", "delete"] as const) {
    voices.command(operation)
      .description(operation === "publish" ? "Publish a draft for speech synthesis" : "Remove one published voice from the shared Inworld workspace")
      .argument("<voice-id>", "Inworld voice ID")
      .allowExcessArguments(false)
      .action(async (voiceId: string) => {
        try {
          const api = createClient().generations;
          if (operation === "publish") {
            await api.publishVoice(voiceId);
            ok("Voice published. Use the same ID with `cohub generate`.");
          } else {
            const { alreadyAbsent } = await api.deleteVoice(voiceId);
            ok(alreadyAbsent ? "No deletable published voice was found." : "Published voice deleted.");
          }
        } catch (error) {
          handleHttp(error);
        }
      });
  }
}
