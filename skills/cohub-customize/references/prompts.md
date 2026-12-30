# Prompt templates

Create `.agents/prompts/<name>.md` directly in that directory for `/<name>`. Use the current Space for live project commands or Home + Save for personal commands. Same-name precedence: platform < Mods < Home < project.

Example `.agents/prompts/review.md` for `/review "src/ui"`:

```markdown
---
description: Review local changes
argument-hint: [path]
category: development
quick-action: true
button-label: Review
order: 10
---

Review changes in $1 (default: all changed files). List regressions by severity with file locations. Do not edit files.
```

Omit the last three fields unless a composer shortcut is wanted. Lower `order` appears first. Match the user's language.

Use `$1`, `$2` for quoted or bare arguments, `${@:2}` for the rest from argument 2, `${@:2:3}` for three arguments, `$ARGUMENTS` or `$@` for all. Context: `{{cohub.space.id}}`, `{{cohub.session.id}}`, `{{cohub.user.uuid}}`.

Check name and source with `cohub prompts ls --space <space-id>` before adding or after changing a command. `/skill:` is reserved for skills.
