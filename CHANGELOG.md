# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Start in a chat**: **Start** can open the agent in Orca's **Chat** UI instead of a CLI terminal. Pick **Chat** or **CLI** beside the agent and workspace; the choice is remembered. Chats launch through Orca's CLI (`orca agent launch --surface chat`), and a launch that falls back to a terminal links that terminal instead.
- **Send to a chat**: **Send to session** and **Link a past session** now include agents running as an Orca **chat** (Chat UI), which have no terminal. A to-do sent to a chat is posted there as your message and linked to it; clicking the linked chat opens its workspace.
- `todos.send` takes `chatId` (or `terminalId`), `agents.running` lists chats beside terminal agents, and `sessions.recent` adds each chat with `chat: true`. A chat carries Orca's own id, so `todos.linkSession`, `sessions.open` and `todos.unlinkSession` take that id as `sessionId`/`key`.

### Changed

- Chats are read and messaged through Orca's CLI (`orca agent list`, `orca agent send`), found beside the app or with `ORCA_CLI_BIN_DIR`. Without a CLI the menus list terminals only, exactly as before; `ORCA_TODO_KANSO_CLI=off` skips it and a path there picks one.

## [0.4.1] - 2026-12-07

### Added

- **Import todo.txt**: a `todo.txt` (and `done.txt`) in a connected folder or at the repo root shows under its project in Manage projects; **Import** writes one to-do file per task and leaves the original. Request: `projects.importTodoTxt`.
- `.kansoignore` in a connected folder lists files Todo Kanso does not read.
- **Connect a folder** page: pick a project, its repo and a folder. Open it from the folder button in the header, **Connect folder** in Settings › Projects, a project's ⋯ › Folder, or an empty project.
- **Let an agent set it up**: an agent finds existing to-do lists in the repo and writes one file per task. Request: `projects.setup`.
- Details of a to-do in a connected project show its **File** with **Open**. Request: `todos.openFile`.
- Guide: a **To-dos as files** section.
- Settings › **Theme**, for narrow panels where the header hides its theme button.

### Changed

- A file without front matter that holds several tasks is listed for conversion instead of read as one to-do.
- Folder suggestions count only files with front matter, or files in folders named like todos or tasks; a docs folder is no longer offered.
- Connecting a folder never rewrites the files already in it; a file changes only when you edit its to-do in Todo Kanso.
- The conversion and setup briefs find checklist files, skip prose and design notes, keep titles to the task's first sentence, and leave every other file as it is.

### Fixed

- **Send to agent** and **Send to session** no longer fail on long text; it arrives as one paste.

## [0.4.0] - 2026-12-07

### Added

- **Sub-issues**: a to-do can sit under another, one level deep. Type `^WEB-12` in quick add to add one; it starts with its parent's project and labels.
- A parent shows its sub-issue progress (`2/3`) on rows and cards; a sub-issue shows `↳ WEB-12`. Details list a to-do's sub-issues with an inline "Add sub-issue", and a sub-issue's Parent row opens or detaches its parent.
- "Make sub-issue of…" in details, dragging a to-do onto another, or turning a checklist item into a sub-issue.
- Settings › Sub-issues: keep them in their status, or list them under their parent.
- Hand-offs name a sub-issue's parent, and list a parent's sub-issues with their status.
- Requests: `todos.add` and `todos.update` take `parent` (an id or address; `null` clears it); `todos.get` returns `parent` and `children`. Removing a parent keeps its sub-issues.
- File storage writes `parent: WEB-12` on sub-issues and reads it back on Refresh.
- **Connect folder** ([#1](https://github.com/0xskars/todo-kanso/issues/1)): a project's `⋯` › Folder in Manage projects connects it to a folder in its repo, syncing both ways. Todo Kanso suggests folders that hold to-dos, with what each holds; **Other folder…** takes any path. Disconnecting deletes nothing.
- **Convert with agent**: files Todo Kanso cannot read are listed under their project with the reason; **Send to agent** or **Copy brief** hands an agent the job of converting them. Refresh shows what is left.
- Lenient reading: a file without front matter reads its title from the first heading or its name, and common keys such as `state`, `tags` and `url` are understood.
- Requests: `projects.folders`, `projects.connect`, `projects.disconnect`, `projects.convert`; `todos.refresh` takes `project`.

### Changed

- Settings › Storage is replaced by a folder per project. Projects that used `files` are connected to `.kanso/todos` automatically, with no file rewritten.
- Files in a connected folder keep their names; only to-dos created in Todo Kanso are named `<ADDRESS>.md`.
- Front-matter keys Todo Kanso does not know survive its writes, and a file it cannot read is never overwritten.
- The header's Refresh shows only when a project is connected to a folder.

### Fixed

- The panel escapes every value it puts into HTML, statuses, priorities and colours included, closing two code-scanning alerts.

## [0.3.0] - 2026-12-06

### Added

- A **Guide** page behind the **?** in the header, or in Settings: the basics, quick add, keys and gestures, working with agents, good practice, and instructions to copy into AGENTS.md or CLAUDE.md. It opens once by itself on a fresh install.

## [0.2.2] - 2026-12-04

### Changed

- New cover and README images: the sidebar panels front and centre, in light and dark.

## [0.2.1] - 2026-12-03

### Added

- An icon: three stones, settled, on a black tile.
- **Open large**: the expand button in the panel's header opens Todo Kanso in a tab, with the list or the board.
- Request `board.open`.

### Fixed

- Long rows no longer scroll the sidebar sideways: titles end in "…" on one line, the address and priority always show, and links, labels and other details give way on a narrow list.
- Long labels, links, project names and code in the details, notes and board cards wrap or end in "…" instead of widening the panel.

### Changed

- A repo on this computer shows as its folder name, with the full path on hover.
- The focus menu leaves out repos that only finished to-dos link to, unless a project links the repo or it is in focus.
- The focus menu shows more before it scrolls.

## [0.2.0] - 2026-12-03

### Added

- **Manage projects**, from the bottom of the focus menu or Settings: rename a project (its addresses stay), change its colour, link it to a repo, or delete it (its to-dos move to No project and keep their addresses).
- Projects can exist without to-dos; they show in the focus menu and the Project field's suggestions.
- A project's linked repo decides where its `.kanso/todos` files go, and focusing on that repo shows its to-dos.
- A **Settings** page behind the gear in the header: Notes pane, Storage and Projects, in step with Orca's Settings.
- Requests `projects.list`, `projects.add`, `projects.update` and `projects.remove`.

### Changed

- Kanso is now called **Todo Kanso**, so it is easier to find in the Orca plugin directory. Its id, repository, data and addresses stay the same.

## [0.1.0] - 2026-12-03

### Added

- To-dos with five statuses (Backlog, Ready, In progress, In review, Done), drag to move or reorder.
- List and board in the right sidebar, and the board in its own tab; open count in the status bar.
- Projects, labels with colours, priority, markdown descriptions and notes with checklists, search.
- Quick add: `#label`, `!priority`, `+project` and links in one line.
- Links to repos, issues and PRs; focus on one project, repo or workspace; progress bar.
- Per-project addresses such as `WEB-12` on rows, cards and the details (a click copies it), read with `todos.get`.
- Agent sessions: start, claim, link, open or resume, with live state and automatic status.
- Send a to-do to an agent already running in an Orca terminal as one paste, or copy it for an agent.
- Notes pane: temporary markdown notes and `.md` files, with copy, delete and Undo.
- Back and forward with swipes, Cmd+[ / Cmd+] and the mouse's buttons.
- Created, updated and completed dates.
- Optional file storage in `<repo>/.kanso/todos/*.md`, with a Refresh button and **Todo Kanso: Reload to-dos from files**.
- Settings: **Notes pane** and **Storage**.
- Requests for agents and scripts through `orca plugin dev request`.
