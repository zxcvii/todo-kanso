<p align="center"><img src="images/icon.png" alt="" width="128" /></p>

<h1 align="center">Todo Kanso</h1>

<p align="center">To-do list and kanban board for <a href="https://orca.dev">Orca</a>, with projects, notes and tasks you can hand to your coding agents.</p>

<p align="center">
  <a href="https://github.com/0xskars/todo-kanso/actions/workflows/ci.yml"><img src="https://github.com/0xskars/todo-kanso/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/0xskars/todo-kanso/releases/latest"><img src="https://img.shields.io/github/v/release/0xskars/todo-kanso?label=release&color=5b8def" alt="Latest release" /></a>
  <img src="https://img.shields.io/badge/license-MIT-5b8def" alt="License: MIT" />
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/hero-dark.png" />
    <img src="images/hero-light.png" alt="Todo Kanso in the Orca sidebar: the list with notes, a to-do sent to a running agent, and projects with a markdown note" width="960" />
  </picture>
</p>

## Features

- **List or board**: Backlog → Ready → In progress → In review → Done, in the sidebar or, one click away, a large tab; drag to move. [Large view →](docs/guide.md#large-view)
- **Projects, labels, priority**: markdown descriptions, checklists, links to issues and PRs, search with `/`. [Quick add →](docs/guide.md#quick-add)
- **Addresses**: every to-do gets one like `WEB-12`, so agents can find it. [CLI →](docs/guide.md#cli)
- **Sub-issues**: split a to-do one level deep with `^WEB-12` in quick add, and hand each piece to its own agent.
- **Manage projects**: rename, recolour, link a repo or delete; addresses never change. [Projects →](docs/guide.md#projects)
- **Agent sessions**: start an agent on a to-do in a CLI terminal or an Orca chat, or let one claim it; its status follows the agent, one click jumps back.
- **Notes pane**: quick markdown notes and `.md` files under your to-dos.
- **Connect folder**: sync a project two ways with a folder of `.md` to-dos in its repo; files keep their names, and an agent converts the ones Todo Kanso cannot read. Connect from the folder button in the header or Settings › Projects › Connect folder. [Connect folder →](docs/guide.md#connect-folder)
- **Back and forward**: swipe, Cmd+[ / Cmd+], or the mouse buttons.
- **Guide**: the **?** in the header explains it in short, with instructions to paste into your agent's AGENTS.md. [Guide →](docs/guide.md)

## Install

Get Todo Kanso from [Orca plugins](https://orca.dev/plugins/0xskars/todo-kanso), or run:

```sh
orca plugin install 0xskars/todo-kanso
```

## License

[MIT](LICENSE)
