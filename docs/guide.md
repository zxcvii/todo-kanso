# Todo Kanso guide

The same in short, with instructions for your agent: the **?** in the panel's header, or **Guide** in Settings.

## Quick add

```
Fix login #auth !high +web acme/web#42
```

`#label` · `!high` `!med` `!low` · `+project` · `^WEB-12` (a sub-issue of WEB-12; it starts with its project and labels) · links (URLs or `owner/repo#123`)

## CLI

Agents and scripts call Todo Kanso's requests with `orca plugin dev request`, which works when Todo Kanso is loaded as a development plugin (key `local.todo-kanso`).

```sh
K=local.todo-kanso
orca plugin dev request $K todos.list --data '{"filter":"active"}' --json
orca plugin dev request $K todos.add --data '{"text":"Fix login #auth !high +web"}' --json
orca plugin dev request $K todos.get --data '{"ref":"WEB-12"}' --json
orca plugin dev request $K todos.update --data '{"id":"<id>","status":"review"}' --json
orca plugin dev request $K todos.add --data '{"text":"Write the tests","parent":"WEB-12"}' --json
orca plugin dev request $K notes.add --data '{"body":"# Findings\n- [ ] Check the cache"}' --json
```

An agent running in an Orca terminal can claim a to-do:

```sh
orca plugin dev request $K todos.claim --data "{\"id\":\"<id>\",\"workspace\":\"$ORCA_WORKSPACE_ID\",\"terminal\":\"$ORCA_TERMINAL_HANDLE\"}" --json
```

| Area | Requests |
| --- | --- |
| To-dos | `todos.list` (`filter?`, `priority?`, `query?`, `project?`, `repo?`), `todos.get` (`ref` or `id`), `todos.add` (`text`, `project?`, `status?`, `parent?`), `todos.update` (`id` plus any of `title`, `status`, `priority`, `tags`, `description`, `notes`, `project`, `links`, `parent`), `todos.move` (`id`, `status?`, `beforeId?`), `todos.remove` (`id`), `todos.clearDone` (`ids?`), `todos.projects`, `todos.refresh` (`project?`) |
| Agents | `todos.start` (`id`, `workspaceId`, `agent`, `surface?` as `cli` or `chat`), `todos.claim` (`id`, `workspace`, `terminal`, `agent?`), `todos.send` (`id`, `terminalId` or `chatId`), `todos.linkSession` (`id`, `sessionId`), `todos.unlinkSession` (`id`, `key`), `sessions.open` (`id`, `key`), `sessions.recent` (`workspaceId?`), `agents.running`, `workspaces.list` |
| Notes | `notes.list`, `notes.add` (`body`, `title?`, `source?`), `notes.update` (`id`, `title?`, `body?`), `notes.remove` (`id`) |
| Labels | `tags.colors`, `tags.setColor` (`tag`, `color`) |
| Projects | `projects.list`, `projects.add` (`name`, `color?`, `repo?`), `projects.update` (`name` plus any of `rename`, `color`, `repo`; `repo: null` unlinks), `projects.remove` (`name`), `projects.folders` (`name`, `repo?`), `projects.connect` (`name`, `repo?`, `folder?`), `projects.setup` (`name`, `repo?`, `folder?`, `terminalId`), `projects.disconnect` (`name`), `projects.convert` (`name`, `terminalId`), `projects.importTodoTxt` (`name`, `file`) |
| Views | `board.open` (the large view, in the focused workspace) |

`parent` is a to-do's id or address, or `null` to clear it. Sub-issues go one level deep: a sub-issue cannot have its own, and a to-do with sub-issues cannot become one. `todos.get` adds `parent` and `children`; removing a parent keeps its sub-issues as plain to-dos.

`todos.send` takes a `terminalId` for an agent in a terminal, or a `chatId` for an Orca chat; `agents.running` lists both, and `sessions.recent` adds chats with `chat: true`. Chats are read and messaged through Orca's CLI (`orca agent list`, `orca agent send`); without it they are left out and terminals work as before.

`todos.start` opens the agent in a terminal by default. Pass `surface: "chat"` to start it in Orca's Chat UI instead; that launch goes through Orca's CLI (`orca agent launch --surface chat`) and needs a workspace on this computer. If Orca cannot open that agent as a chat, it starts a terminal and the to-do links that terminal.

Statuses are `backlog`, `ready`, `doing`, `review`, `done`.

## Projects

**Manage projects…** at the bottom of the focus menu (or **Projects** in Settings) lists every project, even one without to-dos. From a project's `⋯` menu:

- **Rename**: its to-dos follow, keep their addresses, and new ones keep its prefix (`WEB-12` stays `WEB-12`). A project filed in the repo named like it stays linked to that repo.
- **Colour** and **Repository**: the repository is an Orca workspace's repo (`project` in `workspaces.list`). Focusing on that repo shows the project's to-dos.
- **Folder**: **In Kanso** (the to-dos live only in Orca), a folder in the repo, or **Other folder…**. See [Connect folder](#connect-folder).
- **Delete**: its to-dos move to No project and keep their addresses; no to-do is deleted.

`+name` in quick add and the details' Project field create a project when it is new.

## Connect folder

A project lives in Todo Kanso only, or is connected to a folder in its repo and syncs both ways with it: each `.md` file in the folder is one to-do. Open the **Connect a folder** page from the folder button in the header, **Connect folder** in Settings › Projects, a project's `⋯` › **Folder**, or the line in an empty project. Pick the project, its repo and the folder, then **Connect**, or **Let an agent set it up**: a running agent (or **Copy prompt**) looks through the repo for existing to-do lists and turns each task into a file in the folder (request `projects.setup`: `name`, `repo?`, `folder?`, `terminalId`). The Guide's **To-dos as files** section explains it in short. Todo Kanso scans the repo and suggests folders that hold to-dos: files with front matter, or files in folders named like `todos` or `tasks` (`12 to-dos`, `8 files · 3 to convert`), plus `.kanso/todos` as a new folder. **Other folder…** takes any path inside the repo. Connecting reads the folder's files and writes the project's to-dos there; **In Kanso** disconnects. Neither deletes a file, and Todo Kanso never commits.

- Files keep their names. Only to-dos created in Todo Kanso get `<ADDRESS>.md` (`<ADDRESS>-2.md` on a clash).
- Front-matter keys Todo Kanso does not know are kept when it writes the file.
- A file without front matter still reads: the title comes from its first `# heading`, else from the file name, and common keys such as `state`, `tags` or `url` are understood.
- `README`, `INDEX`, `CHANGELOG`, `LICENSE`, `CONTRIBUTING`, `AGENTS` and `CLAUDE` files, and names starting with `_` or `.`, are not to-dos.
- A file Todo Kanso cannot read is never overwritten. Manage projects shows `3 files need converting` under the project; click it for the files and their reasons, then **Send to agent** (a running agent) or **Copy brief**. The brief asks the agent to convert those files in place. Press Refresh afterwards; the list shrinks until it is gone.
- A file without front matter that holds several tasks (at least two `- [ ]` lines at the start of a line, and no `# heading` on top, a list name such as `todo.md` or `backlog.md`, or tasks under two or more `## ` headings) is a list file: it shows to convert as `holds 5 tasks; Todo Kanso reads one to-do per file`. A `# Title` file whose checklist is its steps stays one to-do.
- `.kansoignore` in the folder lists files Todo Kanso never reads, one name per line (`#` comments; a trailing `*` matches a prefix). The brief asks agents to leave a list file untouched, write one file per task, and add its name there. Todo Kanso never writes it.
- A `todo.txt` in the folder or at the repo root (with `done.txt` next to it) shows under the project as `todo.txt · 3 tasks` with **Import**: one new `.md` per task, named from its title, with a `Source:` line in its notes. Priorities, dates, `+project` and `@context` labels, `key:value` pairs and links carry over; the `.txt` is never changed. Once imported it is not offered again until it changes. The request is `projects.importTodoTxt` (`name`, `file`, repo-relative).
- The details of a to-do in a connected project show its **File** (repo-relative) with **Open**, which opens it in the editor (`todos.openFile`, `id`).
- Under a connected project Manage projects also says when the folder is missing (**Reconnect**) or its repo is not open in Orca.

Each file looks like this:

```md
---
id: mx6gpan3-yubw1z
ref: WEB-12
parent: WEB-3
title: "Fix: the login bug"
status: doing
priority: high
labels: [auth]
links:
  - https://github.com/acme/web/issues/7
created: 2026-12-01T10:00:00.000Z
updated: 2026-12-02T09:30:00.000Z
completed:
---

Description in markdown.

## Notes

Notes in markdown.
```

Files are read back only on the header's Refresh button (shown when a project is connected), **Todo Kanso: Reload to-dos from files** or `todos.refresh`: new files become to-dos (a `title` is enough), changed files update theirs, deleted files remove theirs. When both sides changed, the newer `updated` wins. `parent` (only on sub-issues) is the parent's address; an address Refresh cannot find is reported and the to-do is kept as a plain one.

## Large view

The expand button in the panel's header opens Todo Kanso in a tab of the focused workspace, with the list or the board; the tab keeps its own choice, so the panel's stays as it was. Close the tab to go back.

Orca opens tabs only for files in a workspace, so the tab is an empty file, `.kanso/To-dos`, created there once and reused. A `.kanso/.gitignore` beside it keeps both out of git; an existing one is left alone.

## Settings

Change them in Orca's Settings or on Todo Kanso's own Settings page, behind the gear in its header.

| Setting | Default | |
| --- | --- | --- |
| **Notes pane** (`notes.enabled`) | on | Show the Notes pane under the to-dos. |

## Moving from the Storage setting

The **Storage** setting is gone; each project now has its own folder. If Storage was `files`, every project that wrote to `<repo>/.kanso/todos` is connected to `.kanso/todos` on update, with no file rewritten. If it was `orca`, nothing changes.
