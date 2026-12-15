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
	agentWorking = $state(false);
	agentFailed = $state(false);
	private readonly call: VoiceCall;
	private readonly agentTurns = new Set<string>();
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
				this.agentFailed = false;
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
			onAgent: (turnId, status) => {
				if (status === "running") this.agentTurns.add(turnId);
				else this.agentTurns.delete(turnId);
				this.agentWorking = this.agentTurns.size > 0;
				if (status === "failed") this.agentFailed = true;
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
