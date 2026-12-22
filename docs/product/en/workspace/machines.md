---
title: Machines
description: Pair a computer with Cohub and serve its folders as Spaces, so Cohub's agent works in them from the cloud while files stay on the computer.
seoDescription: Pair a computer with Cohub using cohub machine up, serve its folders as Spaces through the relay, and manage your paired machines in Settings → Machines.
---

This page explains how to pair a computer with Cohub, serve its folders as Spaces, share it, and manage paired machines. Cohub's agent runs in the cloud and works in the folder; the files stay on the computer, which only makes an outgoing connection.

## Pair a computer

On a computer where the Cohub CLI is signed in:

```bash
npm install -g @neta-art/cohub-cli
cohub machine up -d
```

For a computer that is not signed in, such as a server, open **Settings → Machines** (`/settings/machines`) and choose **Get a pairing code**, or run `cohub machine pair` elsewhere. Then run the command it shows on that computer:

```bash
cohub machine up --pair ABCD-EFGH-JKMN
```

Pairing asks you to confirm first, because Cohub's agent will run commands on the computer as your user, with your user's access to its files; pass `--yes` to skip the question in scripts. A code works once, within 10 minutes. The machine is named after its hostname, with `-2`, `-3`… added when you already have one by that name; rename it in Settings or with `cohub machine rename`.

`cohub machine up` runs in the foreground until you press Ctrl-C; `-d` keeps it running in the background, and `cohub machine down` stops it.

## Start automatically

On the paired computer, stop any manual instance (Ctrl-C in the foreground or `cohub machine down` in the background), then run:

```bash
cohub machine service install
cohub machine service status
```

The service runs as your user, starts at login and retries if sandboxd crashes. Linux uses a systemd user service; ask an administrator to enable lingering for this user to start at boot without signing in. macOS and Windows start at login. `cohub machine down` stops the current run. `cohub machine service uninstall` turns off automatic startup without unpairing. Restarting does not resume interrupted commands.

## Serve a folder

On the paired computer:

```bash
cohub machine serve ./project            # a new Space named after the folder
cohub machine serve ./project -s <space> # an existing local Space
```

Each folder serves one Space. A folder linked by `cohub runtime up` keeps its Space; stop that Runtime with `cohub runtime down` first. The Space shows as **Serving** in Settings → Machines while the machine is online; **Can't open folder** shows the reason, such as a folder that was moved or one the computer has not allowed.

A computer serves only folders allowed on it, and `cohub machine serve` allows the folder you serve. This limits which folders Cohub opens as Spaces; commands the agent runs are not confined to them. To serve a folder from another device with `cohub machine serve -m <machine> <path>`, allow it on that computer first:

```bash
cohub machine allow ~/projects      # this folder and everything in it
cohub machine disallow ~/projects   # Spaces served from it go offline
```

`cohub machine status` lists the folders a computer allows. While it is online, **Serve a folder** in Settings → Machines browses them and serves the one you pick as a new Space.

`cohub machine unserve ./project` stops serving it. The Space and its Chats stay; it is offline until a machine serves it again.

## Run a command on a machine

```bash
cohub run -m <machine> -- nvidia-smi
cohub run -m <machine> --async -- make render
```

The command runs on that computer, in the home folder of the user it runs Cohub as, and `cohub run` streams its output from there and exits with its exit code. It keeps running if you press Ctrl-C, close the terminal, or the connection drops. Only restarting Cohub on the computer stops it, and the run is then marked as stopped.

With `--async`, `cohub run` prints the Task Run ID and returns. `cohub tasks get <id>` shows how it ended and `cohub tasks stop <id>` stops it. A command an agent runs from a Chat shows among that Space's tasks, and the Chat hears when it ends.

In **Settings → Machines**, enter `ls` and choose **Run**. You can follow the output or stop the command there. `cohub machine ls` lists names and availability for your machines and those shared with you. An authorized Chat agent can use it too. The computer keeps logs for the last 100 runs, up to 1 GiB each. Cohub keeps the last 64 KiB for when the computer is offline.

## Transfer a file

No Space is needed. Run `cohub machine allow ~/projects` on the machine to allow an existing folder. On another device, choose **Transfer a file** or use the CLI:

```bash
cohub machine cp ./scene.blend gpu:~/projects/
cohub machine cp gpu:~/projects/result.mp4 ./
```

Copy one regular file at a time. Existing files are never replaced. Use absolute paths or `~/` on the machine, with a trailing `/` to upload into a directory. Bytes go through the relay. Single uploads are subject to the Cloudflare plan's request size limit.

## Preview ports and control the screen

Both features are owner-only and off by default. Enable only what you need on the paired computer:

```bash
cohub machine allow-port 5173
cohub machine display enable
```

- In **Settings → Machines**, choose **Preview ports**, or run `cohub machine ports <machine>` elsewhere. Keep the 10-minute links private. Only HTTP GET and HEAD to `localhost` are supported, not WebSockets, POST or hot reload. Allow only trusted development servers. Revoke with `cohub machine disallow-port 5173`.
- After confirming in the local terminal, choose **View screen**. Refresh the primary screen snapshot, click a point or type into the focused field. The OS must allow capture and input. Consent expires after an hour. Stop earlier with `cohub machine display disable`.

## Share a machine

```bash
cohub machine share <machine> @alex     # asks first; --yes skips the question
cohub machine unshare <machine> @alex
```

You can also choose **Share** on the machine in Settings → Machines. Sharing needs a username, set in General settings: the people you share with see the machine as `<your username>/<machine>`.

They find it under **Shared with you** in Settings → Machines and in `cohub machine`. They can serve folders it allows as their own Spaces, with **Serve a folder** or `cohub machine serve -m <owner>/<machine> <path>`, and run commands on it with `cohub run -m <owner>/<machine>`. Their commands run as your user on that computer, with your user's access to all of its files, not only the allowed folders, including your Cohub sign-in and the machine's config; anyone they let prompt in their Spaces can also run commands on it. Share a machine only with people you would give that access.

You see their Spaces and commands on your machine and can stop any of them. Stopping sharing, or `cohub machine leave <owner>/<machine>` on their side, stops their commands and takes their Spaces offline; the Spaces and their Chats stay.

## What runs where

- Chats in the Space run Cohub's agent in the cloud. Its file and command tools act in the folder, as your user on that computer, through the relay.
- Downloads, media and HTML preview assets stream straight from the computer through the relay, not through Cohub's API.
- Each Space has its own file watcher and processes. Serving a folder does not enable screen or port access.

## Remove a machine

Remove it in Settings → Machines or with `cohub machine rm <name>`. Its Spaces stay, offline, and the computer is disconnected at once. Running `rm` on the computer itself also deletes its local credential.
