import type {
	VoiceCall,
	VoiceCallCallbacks,
	VoiceCallState,
} from "@neta-art/cohub";
import { sdk } from "#lib/sdk.ts";

export type VoiceCallError = Parameters<
	NonNullable<VoiceCallCallbacks["onError"]>
>[0];

export class VoiceCallSession {
	state = $state<VoiceCallState>("connecting");
	userText = $state("");
	assistantText = $state("");
	speaking = $state(false);
	muted = $state(false);
	startedAt = $state<number | null>(null);
	private readonly call: VoiceCall;
	private answered = false;

	constructor(input: {
		spaceId: string;
		sessionId: string;
		onLevel: (level: number) => void;
		onEnded: (error: VoiceCallError | null) => void;
	}) {
		let error: VoiceCallError | null = null;
		this.call = sdk.voice.startCall({
			spaceId: input.spaceId,
			sessionId: input.sessionId,
			onState: (state) => {
				this.state = state;
				if (state === "live") this.startedAt = Date.now();
				if (state === "ended") input.onEnded(error);
			},
			onUserText: (text) => {
				if (this.answered) {
					this.answered = false;
					this.assistantText = "";
				}
				this.userText = text;
			},
			onAssistantText: (text, final) => {
				this.assistantText = text;
				if (final) this.answered = true;
			},
			onRecorded: () => {
				if (!this.answered) return;
				this.answered = false;
				this.userText = "";
				this.assistantText = "";
			},
			onSpeaking: (speaking) => {
				this.speaking = speaking;
			},
			onLevel: input.onLevel,
			onError: (cause) => {
				error = cause;
			},
		});
	}

	toggleMute() {
		this.muted = !this.muted;
		this.call.setMuted(this.muted);
	}

	end() {
		this.call.end();
	}
}
