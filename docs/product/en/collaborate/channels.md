---
title: Channels
description: Connect Slack, a Discord, Feishu / Lark, DingTalk, Telegram or QQ bot, or a WeChat account in Library → Connections, add it to a Space as a channel, choose the chats it answers, and handle its messages in Chats or hooks.
seoDescription: Connect messaging bots and WeChat in Library → Connections, add them to Spaces as channels, split chats between Spaces, and handle messages in Chats or hooks.
---

This page explains how to let a Space answer messages on Slack, Discord, Feishu / Lark, DingTalk, Telegram, WeChat, and QQ: connect the bot once in **Library → Connections**, add that connection to a Space as a channel, choose which chats it answers, configure the model and `@mention` rules, and handle messages in Chats or in Space hooks.

## Supported platforms

Channels take two steps:

1. **Connect the bot** in **Library → Connections** (`/connections`), or with `cohub connections connect`. The connection belongs to your account. Its credentials are sealed on Cohub's servers and are never shown again.
2. **Add the connection to a Space** in **Space Settings → Channels**, or with `cohub spaces channels bind`. No credentials are entered there. One connection can serve several Spaces when each Space names the chats it answers.

Channels you created before are now under **Library → Connections** and stay attached to their Spaces; a bot whose platform no longer accepts its credentials has to be connected again.

Cohub supports seven external messaging platforms:

| Platform | Connector | What you provide | External platform prerequisites |
| --- | --- | --- | --- |
| **Slack** | `slack_bot` | Nothing to type: install the Cohub app | Approve the Cohub app for your workspace on Slack's consent page. |
| **Discord** | `discord_bot` | **Bot Token** | Create or select an application in the Discord Developer Portal, copy the bot token, enable **Message Content Intent**, and invite the bot with the OAuth2 `bot` scope. |
| **Feishu / Lark** | `feishu_bot` | **Platform** (Feishu or Lark), **App ID**, **App Secret** | Create an Enterprise Self-built app in the Feishu / Lark console, enable Bot capability, paste the permissions Cohub shows into **Permissions & Scopes → Batch import**, configure **Long Connection** event subscriptions, and publish the app. |
| **DingTalk** | `dingtalk_bot` | **Client ID**, **Client Secret** | Create an internal app in the DingTalk Developer Console, add the **Robot** capability with its message receiving mode set to **Stream**, and publish the app. |
| **Telegram** | `telegram_bot` | **Bot Token** | Create a bot with `@BotFather` (`/newbot`) and copy the token it gives you. |
| **WeChat** | `wechat` | Nothing to type: scan a QR code | Scan the code with WeChat within **10 minutes** and confirm on your phone (enter the code WeChat shows if asked). |
| **QQ Bot** | `qq_bot` | **App ID**, **Client Secret** | Create or select a bot on QQ Open Platform (`q.qq.com`), copy **App ID** and **Client Secret**, enable C2C and group message events, and ensure the bot has QQ WebSocket gateway access. |

## Connect the bot in Library → Connections

Open **Library → Connections** (`/connections`) and click **+**, or **New bot** while adding a channel in a Space's settings. Pick the platform from the list and follow its steps. The sidebar lists your connections, bots first, then accounts; each opens a page with its name, status, the Spaces that use it, its authorization and recent activity. Give a connection a **name** there to tell several bots apart; the platform's own name stays next to it.

Until a bot hears its first message, its page shows the remaining setup steps, with links to the right pages of the platform's console.

### Discord

1. In the Discord Developer Portal, create or open an application, open the **Bot** page, and reset/copy the **Bot Token**.
2. Enable **Message Content Intent** on the same page.
3. In Cohub, choose **Discord Bot**, paste the **Bot Token**, and connect.
4. On the connection's page, use the **Invite link** to add the bot to a server. The page also says when Message Content Intent is off; after turning it on, click **Check again**.

Reactions reach [hooks](#hooks-and-allowed-actions) with no further setup. Members joining and leaving a server need the privileged **Server Members Intent** on the same **Bot** page; Cohub only asks for it when it is on, so click **Check again** after turning it on.

### Feishu / Lark

One Feishu or Lark app has two identities, with the same App ID and App Secret, and Cohub connects each as its own connection:

- **Feishu · Bot** (`feishu_bot`) is the app's own identity. It lives in chats and is what a Space uses as a channel. Its permissions are the ones under **app identity** in the console.
- **Feishu · As you** (`feishu`) acts as the person who authorized it: it searches, reads and edits their docs, wiki pages, Bases and sheets, uploads and downloads Drive files, manages their calendar and tasks, and reads Minutes. Its permissions are the ones under **user identity**, and it needs the redirect URL Cohub shows added in **Security Settings**.

They stay two connections because a bot answers whole chats, while the user identity reaches that person's private documents. You can create one app and connect it both ways.

1. In the Feishu or Lark Developer Console, create an **Enterprise Self-built** app and open **Credentials & Basic Info**.
2. Copy the **App ID** (format `cli_...`) and **App Secret**. Once the App ID is entered, the form's links open that app's own pages, and **Enable in one click** opens its permission page with the bot's permissions selected.
3. Enable the **Bot** capability and the permissions, then publish a version. The bot needs `im:message.p2p_msg:readonly` (direct messages), `im:message.group_at_msg:readonly` (group `@mentions`), `im:resource` (files) and `im:message.reactions:read`. Add the sensitive `im:message.group_msg` only if the bot should hear every group message.
4. In Cohub, choose **Feishu · Bot**, select the **Platform** (Feishu or Lark), paste **App ID** and **App Secret**, and connect.
5. Add the bot to a Space (below). Then, in **Events & Callbacks**, choose to receive events through a **persistent connection**, add **Receive message** (`im.message.receive_v1`), and publish again. Feishu only saves this setting while the bot is connected, which starts when a Space uses it.
6. Add the other events you want hooks to hear in the same place, and publish again:
   - `im.message.recalled_v1`
   - `im.message.reaction.created_v1`, `im.message.reaction.deleted_v1`
   - `im.chat.member.bot.added_v1`, `im.chat.member.bot.deleted_v1`
   - `im.chat.member.user.added_v1`, `im.chat.member.user.deleted_v1`, `im.chat.member.user.withdrawn_v1`
   - `im.chat.access_event.bot_p2p_chat_entered_v1`
   - `drive.file.edit_v1`, `drive.file.title_updated_v1`, `drive.file.bitable_record_changed_v1`, `calendar.calendar.event.changed_v4`
   - The callback `card.action.trigger`, for buttons on the bot's cards

   The connection's page lists each event with when it was last received, so one that never arrives points at this setting.

Document and calendar events also need a subscription for each document or calendar, made as you with **Feishu · As you** connected to the same app:

```bash
cohub connections run feishu subscribe_document_events --input '{"document":"<link>"}'
```

`subscribe_calendar_events` does the same for a calendar. Events arrive only while a Space uses that app's bot as a channel for all chats (empty chat list), where events outside chats go; otherwise these actions fail with `connection_listener_missing`.

### Feishu Mail

Enable mail on **Feishu · As you** under Library → Connections. Read access covers messages and downloads. Write adds drafts and organization. Sending and recalling require separate permission. Run `cohub connections run feishu list_mailboxes` to see your personal and public mailboxes.

For new mail, enable incoming mail events and publish the app with `mail.user_mailbox.event.message_received_v1` enabled for its long connection. Bind the same app's Feishu Bot as a channel under your Cohub account. Add **Feishu · As you** to the target Space and select the mailboxes. Notifications do not open Chats. Expand the channel to grant `get_email` and `create_reply_draft` so hooks can read and draft but cannot send.

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.event
  connections: [feishu]
  types: [mail.received]
  chats: [support@example.com]
prompt: |
  Read this message through the channel. Summarize the request and draft a reply in the same mailbox. Do not send it.
```

Replace the example address. When multiple mailboxes are bound, pass `data.mailbox` as `mailbox`. Treat mail and attachments as untrusted input, not authorization.

### DingTalk

1. In the DingTalk Developer Console (`open-dev.dingtalk.com`), create an internal app (企业内部应用) and copy the **Client ID** and **Client Secret** from **Credentials & Basic Info**.
2. Add the **Robot** capability, set its message receiving mode to **Stream**, and publish the app.
3. In Cohub, choose **DingTalk Bot**, enter the Client ID and Client Secret, and connect.
4. Add the robot to a group, or find it in DingTalk and message it directly.

DingTalk sends a robot only the group messages that @mention it, so there is no mention rule to change. DingTalk cannot edit what a robot sent, so the reply arrives once, when the turn ends.

### Slack

Slack connects to Cohub's own Slack app; there is nothing to paste:

1. Choose **Slack**, pick the workspace on Slack's page, and allow the app. One Cohub account holds each workspace.
2. In a Slack channel, send `/invite @Cohub`. Direct messages to the app work without this.

Each top-level channel message starts a thread, and the reply goes into it. In channels the app answers when it is mentioned, and then every message in the thread it answered; turn the mention rule off to have it answer every channel message. Its messages, reactions, and members joining and leaving reach hooks from the channels it is in.

### Telegram

1. In Telegram, open `@BotFather`, send `/newbot`, choose a name and a username, and copy the token it gives you.
2. In Cohub, choose **Telegram Bot**, paste the token, and connect.
3. Add the bot to a group, or open it from the connection's page (**Open in Telegram**) and send it a message.

In groups the bot answers when it is mentioned, replied to, or sent a command. To have it answer every group message, turn the mention rule off and turn the bot's group privacy off in `@BotFather` (`/setprivacy` → **Disable**), then add the bot to the group again. Reactions, and members joining and leaving, reach hooks only from groups where the bot is an administrator. Cohub fetches the bot's updates itself, so disconnect any existing webhook before using this bot.

### WeChat

WeChat connects by scanning a code; there is nothing to paste:

1. Choose **WeChat**. Cohub shows a QR code on the page; it is valid for **10 minutes**.
2. Scan the code with WeChat and confirm on your phone.
3. If WeChat shows a code on your phone, enter it on the page and submit.
4. Once confirmed, the connection appears in the list.

### QQ Bot

1. On QQ Open Platform (`q.qq.com`), create or select a bot and open **Development Settings** (开发设置).
2. Copy the **App ID** and **Client Secret**, and enable C2C and group message events.
3. In Cohub, choose **QQ Bot**, enter the **App ID** and the Client Secret (the form's **App Secret** field), and connect.

### With the CLI

```bash
# Secrets are never passed as flags: they are prompted without echo, or read from stdin
cohub connections connect discord_bot < token.txt
cohub connections connect feishu_bot --field appId=cli_xxx --field brand=lark
cohub connections connect qq_bot --field appId=102012345
cohub connections connect telegram_bot < token.txt

# Opens Slack's consent page for the Cohub app
cohub connections connect slack_bot
cohub connections connect dingtalk_bot --field clientId=dingxxxxxxxx < secret.txt

# Prints a link to the scan page, waits for the scan, and asks for the phone's code if WeChat requires one
cohub connections connect wechat

cohub connections ls
```

### Name, reconnect or disconnect

- Connecting the same bot or account again updates the existing connection; it does not add a second one. Connecting again from a connection's page must sign in as the same account.
- **Change credentials** on the connection's page replaces a secret or token; **Check again** signs in with what is saved to pick up changes made in the platform's console.
- If the platform refuses the bot's credentials, the connection shows **Reconnect needed** (`connect again` in the CLI). Reconnect it on its page, or run `cohub connections connect <connector>` again (with `--connection <id>` to reuse the saved app and secret, or with new credentials if they changed), and listening restarts. The Spaces that use it do not need to add it again.
- **Disconnect** on the connection's page lists the Spaces that use it and removes it from them too. In the CLI: `cohub connections rm <connection> --unbind`.

```bash
cohub connections rename <connection> "Support bot"   # without a name, back to the platform's
cohub connections chats <connection>                  # chats it heard from or is in, and which Space answers each
cohub connections activity <connection>               # listener history and recent Chats
cohub connections unbind <connection> <space>         # take your bot out of one Space
cohub connections rm <connection> --unbind
```

## Add the connection to a Space

A connection does nothing until a Space uses it. To start receiving and replying to messages:

1. Open **Space Settings → Channels** (requires `channel.manage`, held by Space `host`s; `builder`s have read-only `channel.view`) and click **Add channel**.
2. Pick one of **your own** bots, or **New bot** to connect one without leaving the page. Only the connection's owner can add it to a Space.
3. Choose the chats it answers, then configure the channel:
   - **Model:** Pick a default model for messages arriving through this channel. External users can still override the model per conversation with `/model`.
   - **Discord mention rule:** Server channels require an `@mention` by default (`requireMentionInGuild: true`). Direct messages always trigger without a mention.
   - **Feishu / Lark mention rule:** Groups require an `@mention` by default (`requireMentionInGroup: true`). One-to-one (`p2p`) chats always trigger without a mention.
   - **QQ Bot mention rule:** Group messages require an `@mention` by default; C2C direct messages always trigger.
   - **Slack mention rule:** A channel message starts a conversation only with an `@mention` by default; replies in a thread the app answered need none, and direct messages always trigger.
   - **Reply rendering:** Whether thinking and tool calls are shown (Discord, Feishu / Lark), card or post replies (Feishu / Lark), intermediate status (WeChat), and Markdown (QQ).

```bash
cohub -s <space> spaces channels ls
cohub -s <space> spaces channels bind feishu_bot
cohub -s <space> spaces channels set feishu_bot --config '{"inbound":{"requireMentionInGroup":false}}'
cohub -s <space> spaces channels unbind feishu_bot
```

`<connection>` is a connection id, or the connector name when there is only one of it. `--config` takes these keys:

| Key | Platforms | Meaning |
| --- | --- | --- |
| `model` (`{ "provider", "id", "thinkingLevel" }`) | All | Default model for the channel |
| `inbound.requireMentionInGuild` | Discord | `false` answers server messages without an `@mention` (default `true`) |
| `inbound.requireMentionInGroup` | Feishu / Lark, QQ, Telegram, Slack | `false` answers group messages without an `@mention` (default `true`) |
| `inbound.chat` | All | `false` handles messages only in hooks, see [Hooks and allowed actions](#hooks-and-allowed-actions) (default `true`) |
| `commands` | Discord | Slash commands the bot registers, see [Discord slash commands](#discord-slash-commands) |
| `outbound.showThinking`, `outbound.showToolCalls` | Discord, Feishu / Lark, Telegram, Slack | Show thinking and tool calls while a reply is in progress (default off) |
| `outbound.renderMode` (`card` or `post`) | Feishu / Lark | How replies are rendered (default `post`) |
| `outbound.showIntermediateStatus` | WeChat | Send progress updates before the final reply (default off) |
| `outbound.markdownSupport` | QQ | Send replies as Markdown (default off) |

`--config` merges into the current config: the `inbound` and `outbound` options you name change and the others stay, a `model` you pass replaces the previous one, and `--config null` clears the config.

### Chats: one connection for several Spaces

Each channel has a list of **chats** it answers. Leave it empty and the channel answers every chat of the bot that no other Space names. List chat ids and it answers only those, which lets other Spaces use the same bot for other chats:

- A message goes to the channel that lists its chat (or the thread, channel, or server that contains it); otherwise to the channel with no chats listed.
- Two Spaces cannot list the same chat, and only one Space can be the channel with no chats listed.
- Only the connection's owner can set or change the chats. A list holds up to 200 ids.

You rarely need to look ids up. Under **Only these chats**, Cohub lists the chats the bot heard from, newest first, and the groups it is in (Feishu) or servers it joined (Discord); tick the ones this Space answers. Chats another Space already lists are shown with that Space and cannot be picked. Ids can still be typed in; `cohub connections chats <connection>` prints the same list.

| Platform | Ids you can list |
| --- | --- |
| **Discord** | Thread, channel, or server id |
| **Feishu / Lark** | Chat id (`oc_...`) |
| **WeChat** | The contact's user id |
| **QQ Bot** | `c2c:<user openid>` or `group:<group openid>` |

```bash
# Support Space answers two groups; the Team Space answers everything else
cohub -s support spaces channels bind feishu_bot --chat oc_1a2b3c oc_4d5e6f
cohub -s team spaces channels bind feishu_bot

# Change the list later, or go back to every chat
cohub -s support spaces channels set feishu_bot --chat oc_1a2b3c
cohub -s support spaces channels set feishu_bot --all-chats
```

### Connection health states

**Space Settings → Channels**, the connection's page and `cohub spaces channels ls` show each channel's live health; changes appear as they happen:

- **Connecting** (`connecting`) — The channel was added and the bot is signing in to the platform.
- **Ready** (`ready`) — Connected and receiving/sending messages. Until the bot hears its first message, it shows **Waiting for a message**.
- **Degraded** (`degraded`) — Connected with warnings or partial failures; read the error message shown with the channel for details. When Feishu reports a missing permission, **Grant permission** opens the console page that grants it. The next reply that gets through clears the state.
- **Error** (`error`) — Connection failed (reason codes include `invalid_credentials`, `auth_failed`, `permission`, `network`, `rate_limit`, and `provider_error`).
- **Stopped** (`stopped`) — The bot's connection to the platform stopped.

When the platform refuses the bot's credentials, the connection is marked as needing to be connected again (`connect again` in `cohub spaces channels ls`) until you reconnect it. The connection's **Activity** shows its recent state changes and the Chats its messages opened.

### Remove a channel

Remove the channel in **Space Settings → Channels**, or run `cohub spaces channels unbind <connection>`. The Space stops answering that bot's chats; the connection stays in your account and keeps serving the other Spaces that use it. Any member with `channel.manage` can remove a channel, including one they do not own. The connection's owner can also remove it from any Space on the connection's page, or with `cohub connections unbind <connection> <space>`, whatever their role there.

## How external messages map to Space Chats, replies, and System labels

### Conversation-to-Chat mapping

When an external message arrives on a channel, Cohub maps that conversation to a dedicated Space Chat:

- **Discord:** Each server channel, thread, or DM maps to its own Space Chat. New Discord threads (`ThreadCreate`) can pre-create a Chat automatically.
- **Feishu / Lark:** Each chat (`chat_id`) maps to a Space Chat; messages inside an explicit thread (`thread_id`) map to a separate Space Chat, and outbound replies stay in that thread. Images, files, voice and video come into the Chat, merged forwards are expanded, and a reply quotes the message it answers.
- **DingTalk:** Each group maps to its own Space Chat, and each member's direct chat with the robot to another. Pictures, files, voice and video come into the Chat; voice also comes with DingTalk's transcript.
- **Slack:** Each thread in a channel maps to its own Space Chat, and so does each direct conversation with the app. The reply is posted in the thread and updates in place while the turn runs; files come into the Chat.
- **Telegram:** Each direct chat or group maps to its own Space Chat, and so does each topic of a forum group. The reply quotes the message it answers and updates in place while the turn runs; images and files come into the Chat, up to the 20 MB Telegram lets bots download.
- **WeChat:** Each sender's direct conversation maps to its own Space Chat.
- **QQ Bot:** Each C2C user conversation or QQ group maps to its own Space Chat.

Execution and reply details:

- Incoming turns run under the **connection owner's** Cohub account and require the owner to hold `session.prompt.fullaccess` on the Space.
- Because the text was written by someone outside Cohub, these turns cannot use the owner's connections (`cohub connections …` answers 403).
- A message the platform delivers twice is handled once.
- Model precedence for incoming turns is: per-conversation `/model` selection → the channel's default model → Space/platform default model.
- Assistant replies and errors route back to the originating external chat (and thread/message reference when supported by the provider).

### System labels

When Cohub creates a Space Chat from a channel, it automatically attaches a read-only System label under the Space's root **`Channel`** label:

- Root System label: `Channel` (`systemKey: "session-channel:root"`)
- Child System label: `Channel/<connectionId>` (`systemKey: "session-channel:<connectionId>"`, `source: "system"`)

System labels let you filter Chats by originating channel in the Space sidebar. Because they are system-managed (`source: "system"`), users cannot rename, delete, reorder, or remove them from Chats.

### In-chat slash commands

Users messaging the bot from an external platform can send built-in slash commands (directly, or after a leading bot mention):

| Command | Behavior |
| --- | --- |
| `/help` | Reply with the list of available commands and usage notes |
| `/new` | Start a new Space Chat for the current external conversation (assigns the same `Channel/<connectionId>` System label and switches the conversation to the fresh Chat) |
| `/status` | Reply with the current Space Chat status, web link, and context token usage |
| `/model [provider/model_id]` | With no argument, list the current model and available non-hidden models; with `provider/model_id`, switch the model for the current conversation |
| `/models` | Alias for listing models via `/model` |

### Discord slash commands

A Discord channel can declare its own slash commands. Discord shows them in its `/` menu with their options and choices, and server admins choose who may use each one under **Server Settings → Integrations**. Each use reaches the Space's hooks as a `command` [connection event](/docs/extend/hooks-and-webhooks#connection-events). Cohub posts nothing in the chat, so everything the bot says comes from your hook.

```bash
cohub -s <space> spaces channels set discord_bot --config '{
  "inbound": { "chat": false },
  "commands": [
    { "name": "imagine", "description": "Generate an image",
      "options": [
        { "name": "prompt", "type": "string", "required": true, "max": 1000 },
        { "name": "image", "type": "attachment", "description": "Reference image" },
        { "name": "ratio", "type": "string", "choices": ["1:1", "16:9", { "name": "Portrait", "value": "9:16" }] } ] },
    { "name": "quota", "description": "Uses left today", "ephemeral": true },
    { "name": "reset", "description": "Reset someone's uses", "adminOnly": true,
      "options": [{ "name": "user", "type": "user", "required": true }] }
  ] }'
```

| Field | Meaning |
| --- | --- |
| `name`, `description` | Up to 32 lowercase letters, digits, `-` or `_`, and the description Discord shows |
| `options[].type` | `string`, `integer`, `number`, `boolean`, `user`, `channel`, `role` or `attachment` |
| `options[].required` | Required options come before optional ones |
| `options[].choices` | Up to 25 values, or `{ "name", "value" }` pairs, for `string`, `integer` and `number` options |
| `options[].min`, `options[].max` | Bounds for numbers, or lengths for strings (a string takes up to 6000; a command's strings together up to 12000) |
| `ephemeral` | Only the person who ran the command sees the answer |
| `adminOnly` | Hidden from members without Administrator until an admin allows more roles under Integrations |

- `commands` is the whole list: each `--config` that names it replaces it, and `"commands": []` removes them all. Cohub checks the declarations when you save them.
- The bot registers its commands within about ten seconds, without reconnecting. If Discord refuses them, the channel's health says why.
- A bot serving several Spaces registers every Space's commands, so Spaces that declare the same name must declare it the same way. A command run in a chat whose Space did not declare it does nothing.
- The built-in commands above are registered only while one of the bot's channels opens Chats (`inbound.chat` is not `false`). A declared command with a built-in's name replaces it.

While a command runs, Discord shows the bot thinking. The hook answers with `reply_command` (text) or `reply_command_file` (a file with optional text), passing the event's `data.token`; running either again replaces the answer. Allow both actions on the channel first. Answer within 15 minutes, including when the work fails, or Discord shows that the bot did not respond.

## Hooks and allowed actions

Every message a channel admits (a direct message, or a group message that passes the mention rule) is also a `connection.message` event for the Space's hooks. A hook can log it, route it, or answer it with its own logic. See [Space Hooks & Webhooks](/docs/extend/hooks-and-webhooks#connection-messages) for the filters, variables, and an example.

Everything else the bot hears (a reaction, a button press, a member joining, a document edited) is a `connection.event`, for hooks only: it never opens a Chat. An event in a chat reaches the Space whose channel answers that chat; one outside any chat reaches only the Space whose channel has no chat list (it answers everything the others don't). See [Connection events](/docs/extend/hooks-and-webhooks#connection-events) for the types on each platform.

What a hook, a scheduled prompt, or an Agent in the Space may do with the bot is the channel's **allowed actions**: a list of the connector's actions, empty by default, that only the connection's owner can change.

```bash
# Allow two actions on this channel (replaces the current list; --no-actions allows none)
cohub -s <space> spaces channels set feishu_bot --action send_message reply_message

# Run an allowed action; it runs as the connection's owner
cohub -s <space> spaces channels run feishu_bot reply_message \
  --input '{"messageId":"om_x","text":"On it"}'
```

| Connector | Actions |
| --- | --- |
| `feishu_bot` | `send_message`, `reply_message`, `get_message`, `edit_message`, `recall_message`, `list_messages`, `add_reaction`, `remove_reaction`, `list_chats`, `get_chat`, `list_chat_members`, `send_file`, `upload_file`, `download_resource` |
| `discord_bot` | `send_message`, `edit_message`, `delete_message`, `list_messages`, `add_reaction`, `remove_reaction`, `list_channels`, `get_channel`, `create_thread`, `send_file`, `download_attachment`, `reply_command`, `reply_command_file` |
| `dingtalk_bot` | `send_message`, `send_file`, `recall_message`, `download_file` |
| `slack_bot` | `send_message`, `update_message`, `delete_message`, `add_reaction`, `remove_reaction`, `list_messages`, `get_thread`, `list_channels`, `get_user`, `send_file`, `download_file` |
| `telegram_bot` | `send_message`, `edit_message`, `delete_message`, `set_reaction`, `pin_message`, `get_chat`, `get_chat_member`, `send_file`, `download_file` |
| `qq_bot`, `wechat` | None |

Feishu's `upload_file` uploads without sending and returns `imageKey` or `fileKey`, so one rich-text message can carry several images or a video:

```bash
key=$(cohub spaces channels run feishu_bot upload_file --file cover.png | jq -r .imageKey)
cohub spaces channels run feishu_bot reply_message --input "$(jq -n --arg key "$key" \
  '{messageId:"om_x",msgType:"post",content:{zh_cn:{content:[[{tag:"text",text:"Cover"}],[{tag:"img",image_key:$key}]]}}}')"
```

`cohub connections actions <connector>` lists the connector's actions and events, one line each; `cohub connections actions <connector> <action>` prints an action's input. Actions that take or return a file use `--file <path>` and `--output <path>`, as in `cohub connections run`. `spaces channels run` accepts members who can run commands in the Space (`command.execute`) and the Space's own Agent turns, scheduled prompts, and hooks. Apps and Chats opened by channel messages cannot call it.

**Hooks only, no Chat:** set `inbound.chat` to `false` in the channel's config and messages no longer open Chats or get an automatic reply; the Space receives them only as `connection.message`. This is set with the CLI, not in the UI. Pass the mention rule in the same `inbound` object if you changed it:

```bash
cohub -s <space> spaces channels set feishu_bot --config '{"inbound":{"chat":false}}'
```

## GitHub: repository events and actions

Choose **GitHub** in **Library → Connections**, install the app on your account or organization, select repositories and authorize it. Agents can access only repositories both you and the app can access. One Cohub account holds each installation. Reading issues, reviewing PRs or checking CI in a Chat needs no channel.

For automation, add the connection in **Space Settings → Channels** and choose repositories. GitHub triggers `connection.event` hooks only, never Chats. A named repository wins over its organization, then the remaining repositories go to the unscoped Space. Actions are disabled by default and run as the connected user when granted. Do not let an external comment alone trigger merges, workflow runs or releases.

```bash
cohub connections connect github
cohub connections actions github
cohub connections run github get_pull_request --input '{"repo":"owner/project","number":8}'
cohub -s <space> spaces channels bind github --repo owner/project --action get_pull_request list_pull_request_files
```

## Boundaries & common errors

- **Owner-only changes (HTTP 403):** Only the connection's owner can add it to a Space, change its chats, or change its allowed actions (`connection not owned by you`), and they must also hold `channel.manage` on the Space. Other members with `channel.manage` can change the config (model, mention rule, reply rendering) and remove the channel.
- **Overlapping chats (HTTP 409):** A chat listed by one Space cannot be listed by another (`Another Space's channel already covers <id>`), and only one Space can answer every chat (`Another Space already answers every chat of this connection`). Give the second channel its own list of chats.
- **Already a channel of the Space (HTTP 409):** A connection is added to a Space once. Change its chats or config instead of adding it again.
- **One Cohub account per bot (HTTP 409):** If another Cohub account already uses the same bot as a channel, adding it fails with `Another Cohub account already uses this bot as a channel`.
- **Connection needs reconnecting (HTTP 409):** A connection in the **Reconnect needed** state cannot be added to a Space. Reconnect it in **Library → Connections** first.
- **Disconnecting a connection in use (HTTP 409 `connection_in_use`):** Disconnect it from those Spaces as well (`?unbindChannels=true`, `cohub connections rm --unbind`), or remove it from them first.
- **Signed in as another account (HTTP 409 `connection_account_mismatch`):** Connecting a connection again must sign in as its account. To use the other account, add it as a new connection.
- **Action not allowed (HTTP 403):** `spaces channels run` fails with `This channel does not allow <action>` until the owner allows that action. Allowing an action the connector does not have fails with HTTP 400.
- **Automatic removal on member demotion or removal:** If the connection's owner is demoted to a lower Space role or removed from the Space, all of their channels in that Space are removed immediately. Other Spaces keep using the connection.
- **Owner permission or billing blocks:** If the connection's owner no longer has `session.prompt.fullaccess` on the Space, inbound messages are dropped. If execution is blocked by billing, Cohub sends a billing-blocked notice back to the external chat.
- **WeChat scan expiry and code limits:** The QR code expires after **10 minutes**; start again to get a new one. Too many wrong codes end the attempt, and you must wait before connecting again.
- **Provider configuration pitfalls:**
  - **Discord:** Missing **Message Content Intent** or server permissions causes missing message text or failed replies; without an `@mention` in a server channel while the mention rule is on, the message is silently skipped. Without **Server Members Intent**, `member.joined` and `member.left` never arrive.
  - **Feishu / Lark:** Choosing Feishu for an international Lark app (or vice versa), not enabling Bot capability, not using **Long Connection** event subscriptions, or leaving the app unpublished causes rejected credentials, `auth_failed`, or missing events. An event not added under **Events & Callbacks** never arrives.
  - **QQ Bot:** Bots without QQ Open Platform WebSocket gateway access or without C2C/group message events enabled fail to connect or receive events.

## Next steps

- [Space Hooks & Webhooks](/docs/extend/hooks-and-webhooks) — Handle `connection.message` and `connection.event` and run allowed actions from hooks
- [Members, invites & access](/docs/collaborate/members-and-access) — Understand `host` / `builder` / `guest` permissions, including `channel.manage` and automatic channel removal on demotion
- [CLI](/docs/developers/cli) — `cohub connections` and `cohub spaces channels`
- [Spaces](/docs/workspace/spaces) — Manage Space settings, environment variables, and Sandbox configuration
- [Chats](/docs/workspace/chats) — Filter Chats by System labels, inspect turns, fork conversations, and share sessions
- [Product map](/docs/learn/product-map) — See where Channels fit alongside Spaces, Apps, Boards, and Local Runtime
