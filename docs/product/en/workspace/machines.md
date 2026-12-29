---
title: Machines
description: Pair a computer with Cohub and serve its folders as Spaces, so Cohub and the Harnesses on that computer work in them while files stay there.
seoDescription: Pair a computer with Cohub using cohub machine up, serve its folders as Spaces through the relay, and manage your paired machines in Library → Machines.
---

This page explains how to pair a computer with Cohub, serve its folders as Spaces, share it, and manage paired machines. Cohub works in the folder from the cloud, and Harnesses installed on the computer, such as Claude Code and Codex, run there. The files stay on the computer, which only makes outgoing connections.

## Pair a computer

On a computer where the Cohub CLI is signed in:

```bash
npm install -g @neta-art/cohub-cli
cohub machine up
```

For a computer that is not signed in, such as a server, open **Library → Machines** (`/machines`) and choose **Get a pairing code**, or run `cohub machine pair` elsewhere. Then run the command it shows on that computer:

```bash
cohub machine up --pair ABCD-EFGH-JKMN
```

That one command pairs the computer, starts Cohub in the background and brings it back after a restart. It also lets you view and control the computer's screen from Cohub; add `--no-display` to leave that off.

Pairing asks you to confirm first, because Cohub's agent will run commands on the computer as your user, with your user's access to its files; pass `--yes` to skip the question in scripts. A code works once, within 10 minutes. The machine is named after its hostname, with `-2`, `-3`… added when you already have one by that name; rename it in Settings or with `cohub machine rename`.

## Start and stop

`cohub machine down` stops Cohub until the computer restarts or you run `cohub machine up` again. A stop or restart ends the commands running through Cohub; they do not resume.

`cohub machine logs --follow` shows what Cohub is doing on the computer: connections, the folders it serves and errors. Add `--level warn` for problems only.

The service runs as your user and retries if it crashes. On Linux it starts with the computer, by enabling lingering for your user (`loginctl disable-linger` undoes that); where the system does not permit it, and on macOS and Windows, it starts when you sign in. `cohub machine service status` shows it, and `cohub machine service uninstall` turns off automatic startup without unpairing; then use `cohub machine up -d` to serve without it.

Where there is no service to install, such as in a container, `up` says so and runs in the background until the computer restarts. `-d` does the same on any computer, and `--foreground` keeps Cohub in the terminal until you press Ctrl-C.

## Serve a folder

While the computer is online, open it in **Library → Machines**, choose **New Space from a folder** and pick any folder on it. Or on the paired computer:

```bash
cohub machine serve ./project            # a new Space named after the folder
cohub machine serve ./project -s <space> # an existing local Space
```

Each folder serves one Space. A folder linked by `cohub runtime up` keeps its Space; stop that Runtime with `cohub runtime down` first. In Library → Machines the Space has a green dot (**Serving**) while the machine is online; **Can't open folder** shows the reason, such as a folder that was moved or one the computer has not allowed.

A computer serves only folders allowed on it. As its owner, you allow a folder by serving it, from the page or with `cohub machine serve`, also from another device with `-m <machine>`. People you share the computer with can only use folders you already allowed. This limits which folders Cohub opens as Spaces; commands the agent runs are not confined to them.

```bash
cohub machine allow ~/projects                 # this folder and everything in it
cohub machine allow /srv/projects -m <machine> # the same, on another of your machines
cohub machine disallow ~/projects              # on the computer: Spaces served from it go offline
```

`cohub machine status` lists the folders a computer allows.

`cohub machine unserve ./project` stops serving it. The Space and its Chats stay; it is offline until a machine serves it again.

## Use Claude Code, Codex and other local Harnesses

A Space on your machine works like any local Space: the Harnesses installed on the computer, such as Claude Code, Codex or Pi, appear in the composer's model picker beside Cohub, with their own login and models. Click the computer icon in the Space to see which ones are connected.

- After you install or sign in to a Harness, run `cohub machine down && cohub machine up` on the computer.
- Your Spaces automatically import earlier local chats and sync new ones in the folder, including chats from VS Code. Subfolders served as separate Spaces are excluded. Members with chat access can see the history, which may contain sensitive information.
- Click the computer icon in an open Space to see sync status or select **Import history** to retry missing chats. From the CLI, use `cohub machine import -s <space>` (optionally `--harness codex --session <native-id>`) and `cohub runtime status -s <space>`.
- Spaces of people you share the computer with use Cohub only, so nobody else spends your Claude or Codex quota from the picker. Commands they run on the computer still run as your user.
- If none appear, update Cohub on the computer: `npm install -g @neta-art/cohub-cli@latest && cohub machine down && cohub machine up`.

## Run a command on a machine

```bash
cohub run -m <machine> -- nvidia-smi
cohub run -m <machine> --async -- make render
```

The command runs on that computer, in the home folder of the user it runs Cohub as, and `cohub run` streams its output from there and exits with its exit code. It keeps running if you press Ctrl-C, close the terminal, or the connection drops. Only restarting Cohub on the computer stops it, and the run is then marked as stopped.

With `--async`, `cohub run` prints the Task Run ID and returns. `cohub tasks get <id>` shows how it ended and `cohub tasks stop <id>` stops it. A command an agent runs from a Chat shows among that Space's tasks, and the Chat hears when it ends.

Open the machine in **Library → Machines**, enter `ls` under **Commands** and choose **Run**. Select a command to see all of it with its output. You can also stop it, or put it back in the field to use again. `cohub machine ls` lists names and availability for your machines and those shared with you. An authorized Chat agent can use it too. The computer keeps logs for the last 100 runs, up to 1 GiB each. Cohub keeps the last 64 KiB for when the computer is offline.

## Transfer a file

No Space is needed. Choose **Transfer a file**, where you can browse to the folder to upload to, or use the CLI. The folder must be allowed; if it is not yet, the page offers to allow it:

```bash
cohub machine cp ./scene.blend gpu:~/projects/
cohub machine cp gpu:~/projects/result.mp4 ./
```

Copy one regular file at a time. Existing files are never replaced. Use absolute paths or `~/` on the machine, with a trailing `/` to upload into a directory. Bytes go through the relay. Single uploads are subject to the Cloudflare plan's request size limit.

## Open ports and control the screen

Only the owner can turn these on.

- **Ports:** open a server on the computer's `localhost` from anywhere, as through a tunnel: a dev server with hot reload, a file manager, an admin page. In **Library → Machines**, enter a port such as `5173` under **Public ports**, choose **Make public** and open the address it lists. In the CLI, use `cohub machine allow-port 5173 -m <machine>` and `cohub machine ports <machine>`. All HTTP requests and WebSockets work. A dev server that refuses unknown hosts needs the address allowed: in Vite, set `server.allowedHosts` to `[".cohub.live"]`. Each port has its own public address, which stays the same and works until you close the port: anyone with it can open the port without signing in to Cohub, so open only what has its own login or may be public. Closing it in the port's ⋯ menu or with `cohub machine disallow-port` works at once.
- **View screen:** on from pairing, unless you passed `--no-display`. Opening the machine shows its primary screen. The picture appears at once through Cohub's relay, then becomes live video, sent directly between you and the computer where both networks allow it. If video cannot get through, the picture stays with fewer updates and adapts to your connection. Use the mouse and keyboard as if you sat there; on a phone, tap, pinch to zoom, or switch to trackpad mode. It pauses while out of sight. Live video on Linux needs `ffmpeg` (GStreamer on GNOME); without it the picture still updates. The system must allow capture and input: on macOS, allow Screen Recording and Accessibility in System Settings; Linux needs an X11 session, GNOME, or a Wayland compositor such as niri, Sway or Hyprland. GNOME on Wayland asks on the computer’s screen when you pair it or run `cohub machine display enable`; answer there once ([what it needs](/docs/workspace/displays)). Only the computer itself can change this, with `cohub machine display disable` and `cohub machine display enable`. Computers paired before this was on by default stay off until you enable it there.

## Share a machine

```bash
cohub machine share <machine> @alex     # asks first; --yes skips the question
cohub machine unshare <machine> @alex
```

You can also open the machine in Library → Machines and choose **Share** in its ⋯ menu. Sharing needs a username, set in General settings: the people you share with see the machine as `<your username>/<machine>`.

They find it under **Shared with you** in Library → Machines and in `cohub machine`. They can serve folders it allows as their own Spaces, with **New Space from a folder** or `cohub machine serve -m <owner>/<machine> <path>`, and run commands on it with `cohub run -m <owner>/<machine>`. Their commands run as your user on that computer, with your user's access to all of its files, not only the allowed folders, including your Cohub sign-in and the machine's config; anyone they let prompt in their Spaces can also run commands on it. Share a machine only with people you would give that access.

You see their Spaces and commands on your machine and can stop any of them. Stopping sharing, or `cohub machine leave <owner>/<machine>` on their side, stops their commands and takes their Spaces offline; the Spaces and their Chats stay.

## What runs where

- Chats in the Space run Cohub's agent in the cloud. Its file and command tools act in the folder, as your user on that computer, through the relay.
- Downloads, media and HTML preview assets stream straight from the computer through the relay, not through Cohub's API.
- Each Space has its own file watcher and processes. Serving a folder does not enable screen or port access.

## Remove a machine

Remove it in Library → Machines or with `cohub machine rm <name>`. Its Spaces stay, offline, and the computer is disconnected at once. Running `rm` on the computer itself also deletes its local credential.
