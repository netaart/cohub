# Speech

Chat replies can be read aloud. The audio is rendered once per reply and voice, stored on the turn, and shared by every viewer with that voice.

## Configuration

A voice is set in `.cohub/speech.json`. The file has the same shape at three levels:

| Level | Location |
| --- | --- |
| Space | `.cohub/speech.json` in the Space |
| User | `.cohub/speech.json` in the user's Home Space |
| Platform | `.cohub/speech.json` in the platform Space |

```json
{
  "tts": {
    "model": "qwen-audio-3.1-tts-flash",
    "meta": { "voice_prompt": "A calm, clear narrator with a warm tone" },
    "parameters": { "instructions": "Speak at a relaxed pace." }
  }
}
```

`tts` is a [generation](generations.md) request without its text: `model` is a speech model from `GET /api/models?modelType=multimodal`, and `meta` and `parameters` are validated against that model's declaration. `references` lists `https` recordings to clone a voice from; each becomes an `audio` input block.

The first level that defines `tts` wins as a whole: Space, then user, then platform. Levels are never merged, because voice fields are specific to each model. Without a voice at any level, the read-aloud button is hidden. A missing or invalid file is treated as no voice at that level. A Space that is still preparing returns 503 rather than falling back to another level.

User and platform files take effect once their Home Space or platform Space is saved and published. Space files apply as soon as they are written.

## API

```http
POST /api/sessions/:sessionId/turns/:turnId/speech
```

Requires `session.view` and `generation.create`. Returns `{ speech: TurnSpeech }` for the caller's voice. Its segments are stored at `turn.meta.speech[voice]` and pushed with `session.turn.updated`. Members with different voices each get their own entry and never overwrite one another.

```ts
type TurnSpeech = {
  voice: string; // hash of the voice configuration
  segments: Array<{ taskId: string; status: "pending" | "completed" | "failed"; url?: string }>;
};
```

Only a completed agent turn's final reply is spoken. Code blocks, links, URLs and Markdown markup are dropped. Text over 6,000 characters is cut at a sentence boundary. The text is split into segments. The first is short so playback can start early; later ones hold up to about 480 characters.

The call is idempotent:

- Stored segments for the voice are returned as they are.
- Failed segments are rendered again. So are pending segments whose task finished without settling them, or never started within a minute.

Concurrent callers race on a compare-and-swap of `turn.meta.speech[voice]`, so a reply is rendered at most once per voice.

Each segment is a `generation.speech` task in the turn's Session: a generation that `data.speech` ties to its turn segment. The task follows the Session's access rules; its separate type keeps it out of generation feeds and Session stats. The caller is billed like any generation. When the task ends, the worker records the audio URL, or the failure, on that segment and publishes the turn. A segment whose task no longer matches is left untouched.

| Error | Status |
| --- | --- |
| `turn_not_speakable` | 409: not a completed agent reply, or nothing to read |
| `speech_unavailable` | 404: no voice configured |
| `speech_config_preparing` | 503: the Space is still preparing |
| `invalid_generation_input`, `generation_model_not_found` | 400 / 404: the voice does not fit its model |
| billing | 402: standard conversion payload |

`GET /api/spaces/:id/startup` reports the caller's `speechVoice` (or null). Clients cache it to show the button, and to play stored audio of that voice with no request. When the voice config cannot be read, the field is left out and clients keep their cached value.

## Clients

- Web: the speaker button under a reply plays the segments in order and starts as soon as the first is ready. One reply plays at a time.
- SDK: `client.space(spaceId).session(sessionId).turn(turnId).speak()`.
- CLI: `cohub spaces sessions turns speak <sessionId> <turnId>` waits for the audio and prints its URLs. Pass `--no-wait` to return at once. The exit code is 1 unless every segment completed.

## Voice calls

Holding the microphone button in a Session's composer starts a full-duplex voice call with Doubao Seeduplex. Releasing it after the haptic tick connects the call; a short press is still voice input.

The browser talks to the gateway at `/voice-call/ws`: JSON text frames for control and captions, binary frames for audio (16 kHz PCM16 up, 24 kHz PCM16 down). The gateway reuses `VOLC_ASR_API_KEY`.

The gateway holds no permission logic. It forwards the client's bearer to the API's internal voice-call routes, which resolve it the way the internal prompt route does: an App token narrows the account to that App's grants, and an ended App token is refused instead of falling back to the account. Rounds are recorded on the Turn with the App's `attribution`. App tokens live an hour, so the gateway asks the client for a fresh one (`{ type: "token" }`) two minutes before it expires and ends the call if none arrives or the new one is refused. While the API cannot answer, the gateway keeps checking that same token until the old one expires.

A call is held in a Space, with or without a Session.

**In a Session** (the composer, or an App passing `sessionId`):

- A call needs `session.view` and `session.prompt.readonly` in the Session.
- It starts from the Session's latest finished rounds that have both a question and an answer: at most 20, newest first within about 4,000 characters, since this context is billed as input on every spoken round.
- Each round, an utterance and the reply to it, is recorded as a `voice` Turn: settled at once, never run by an agent, and read by later agent Turns as ordinary context. A reply the user talks over is recorded as `interrupted`.
- Work for the agent goes through two tools offered to the voice model when the user may prompt the Session with full access (`session.prompt.fullaccess`). `ask_agent` submits the user's own words as an ordinary, billed agent Turn (source `voice_call`), after every earlier round is recorded; that round is not also recorded as a `voice` Turn. When the agent Turn settles, the first speech segment of its reply is read out verbatim once nobody is talking. `check_agent` answers progress questions from the tasks of this call, so asking "is it done?" does not start another Turn.
- The composer gives the voice model no instructions, only these tool descriptions and the Session context, so it keeps its own speaking style and follows the user's language.
- Seeduplex tends to hand requests for long, detailed explanations to the agent whatever the tool description says; the agent then writes them into the Session.

**Without a Session** (Apps): a call needs `generation.create` in its Space and keeps nothing but usage. The App may pass `context`, user/assistant pairs of earlier rounds.

Either kind may set:

- `instructions`, the system prompt (up to 8,000 characters);
- `voice`, one of `VOICE_CALL_VOICES`, from Volcengine's list for TTS 2.0, S2S-O2.0 and S2S full duplex;
- `tools` the App runs in its own page, at most 16. The gateway relays each `tool.call` to the client and returns its `tool.result` to the model. The model stays silent until every call it made has a result, so a call without one in 15 seconds, or still open when the call ends, is answered by the gateway. Results are cut at 2,000 characters. `tools` messages replace the set mid-call; `ask_agent` and `check_agent` are reserved.

`say` speaks a text word for word once nobody is talking.

- One call per user: a new call ends the previous one. A call lasts at most 30 minutes and hangs up after 5 minutes without speech while no agent task is running.
- Calls are not billed. When a call ends, its token usage is recorded once, like a completion, as `voice_call` [model usage](model-usage.md) in its Space and Session, attributed to the App that started it. Cached input tokens count as `cacheRead`. Usage of a call the gateway loses mid-way is not recorded.

SDK: `client.voice.startCall({ spaceId, sessionId?, instructions?, voice?, context?, tools?, ...callbacks })`, called from a user gesture. In an App, declare `<meta name="cohub:devices" content="microphone">` and request the microphone before the call: the first approval reloads the App once. On Android, App frames may capture once the web app has allowed them.
