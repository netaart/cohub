import type { VoiceInputClient } from "@neta-art/cohub";
import { sdk } from "#lib/sdk.ts";

const USED_KEY = "cohub:voice-input-used";

let client: VoiceInputClient | null = null;

export function getVoiceInputClient() {
	client ??= sdk.voice.createInputClient();
	return client;
}

export function prepareVoiceInput() {
	void getVoiceInputClient()
		.prepare()
		.catch(() => undefined);
}

export function rememberVoiceInputUse() {
	try {
		localStorage.setItem(USED_KEY, "1");
	} catch {}
}

export function hasUsedVoiceInput() {
	try {
		return localStorage.getItem(USED_KEY) === "1";
	} catch {
		return false;
	}
}
