---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Connections hear more than messages and move files. Space hooks can listen for `connection.event` (reactions, button and card presses, bots and members joining or leaving, direct chats opened, and subscribed Feishu documents, Bases and calendars changing), filtered by `on.types`. `Connector.events` now lists `{ type, description, scopes }` instead of hook event names, and `ConnectionActivity.received` says when each type was last heard. Actions can take a file (`run(id, action, input, { file })`, CLI `--file`) or return one (`download(id, action, input)`, CLI `--output`), on connections and on Space channels alike. Feishu gains search, document writing, Base record writes, sheets, drive, wiki and calendar actions as the user, and message editing, recall, reactions, members and file send/download as the bot; Discord Bot gains message history, channels, reactions, edits, threads and file send/download.
