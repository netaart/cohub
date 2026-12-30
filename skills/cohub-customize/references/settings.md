# Agent settings and voice

## Rules, skills and Mods

- Always-on instructions: edit the relevant root `AGENTS.md` or `CLAUDE.md`.
- On-demand workflow: `.agents/skills/<name>/SKILL.md` with YAML `name` and `description` (when to use it), then short Markdown instructions. Match the directory name. Verify with `cohub skills ls --space <space-id>`.
- Reusable text command: use a [prompt template](prompts.md) instead.

Project files are live. For personal defaults, edit Home and publish with a Save. To share across selected Spaces, publish a dedicated Mod Space and mount it in each target. Review what the Save exposes first. Edit the source, never the read-only `/mods/<slug>` or `/configs/user` copy. Priority: platform < Mods < Home < project.

## Read-aloud voice

Edit `.cohub/speech.json`. The first configured `tts` wins: current Space, published Home, platform. Remove just `tts` to inherit again.

Choose a speech model with `cohub models ls --model-type multimodal --category audio` and `cohub models show <model>`. Set `tts.model` to its ID; include only supported `meta`, `parameters` and `references` (HTTPS URL array). Test with Read Aloud. For generating a standalone audio file use `cohub-generate`.
