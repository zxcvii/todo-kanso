// The Guide page: what Todo Kanso does, in short sections, and instructions to hand an agent.
import { esc } from './html'
import { inline } from './markdown'
import { BOARD_ICON, COPY, copyButton, EXPAND_ICON, type Copied } from './view'

/** Ready to paste into AGENTS.md, CLAUDE.md or a prompt; true for installed plugins (see model.ts handoffText, todofile.ts). */
export const AGENT_BRIEF = `## Todo Kanso

The user keeps to-dos in Todo Kanso, a to-do list in Orca.

- A to-do handed to you starts with \`Todo Kanso to-do <ADDRESS>: <title>\`, then its description (what done looks like), \`Notes:\` and \`Links:\`.
- Name the address, such as WEB-12, when you report on a to-do.

In a project connected to a folder, each to-do is also a \`.md\` file in that folder of its repo; the hand-off names it on a \`File:\` line.

- Files keep their names; to-dos created in Todo Kanso are named \`<ADDRESS>.md\`. \`README\`, \`INDEX\`, \`CHANGELOG\`, \`AGENTS\` and \`CLAUDE\` files, and names starting with \`_\` or \`.\`, are not to-dos.
- Front matter: \`id\`, \`ref\`, \`parent\`, \`title\`, \`status\`, \`priority\`, \`labels\`, \`links\`, \`created\`, \`updated\`, \`completed\`. Other keys are kept. The description follows; notes go under \`## Notes\`.
- You may change \`status\` (backlog, ready, doing, review, done) and the notes; then set \`updated\` to the current UTC time. Never change \`id\` or \`ref\`.
- When you finish, set \`status: review\`.
- A sub-issue is a file with \`parent: <ADDRESS>\`, its parent's address; a sub-issue cannot have its own.
- To add a to-do, create a new \`.md\` file in the folder; only \`title\` is needed:

\`\`\`md
---
title: What needs doing
---
\`\`\`

The user presses Refresh in Todo Kanso to load file changes.

Optional, on development loads only: \`orca plugin dev request local.todo-kanso todos.list --json\`
`

/** Quick add examples, as typed. */
export const QUICK_ADD_EXAMPLES = ['Fix login on Safari #auth !high +web', 'Review acme/web#42 !low']

type Key = { keys: string[]; text: string }
/** `items`: inline markdown; `{expand}` and `{board}` stand for the header's icons. */
type Section = { id: string; title: string; lead?: string; items: string[]; code?: string[]; keys?: Key[]; after?: string }

export const GUIDE_SECTIONS: readonly Section[] = [
  {
    id: 'basics',
    title: 'Basics',
    items: [
      'Five statuses: Backlog, Ready, In progress, In review, Done. Click the circle to mark a to-do done; drag to move it.',
      'List or board: {board} in the header switches. {expand} opens either in a large tab of its own.',
      'Click **All work** to focus on one project, repo or workspace.',
      '**Priority** shows one level at a time; the bar on top is your progress by status.',
      'Click a to-do for its details: description, checklists, labels, links and agents.',
      'Sub-issues split a to-do one level deep; `^WEB-12` in quick add files one under WEB-12.',
      'A project can keep its to-dos as files in its repo; see To-dos as files.'
    ]
  },
  {
    id: 'quick-add',
    title: 'Quick add',
    lead: 'Type into Add a to-do and press Enter:',
    code: QUICK_ADD_EXAMPLES,
    items: [
      '`#label` adds a label.',
      '`!high` `!med` `!low` set the priority.',
      '`+project` files it under a project, new or not.',
      '`^WEB-12` makes it a sub-issue of WEB-12, with its project and labels.',
      'Links and `owner/repo#123` become link chips.'
    ]
  },
  {
    id: 'keys',
    title: 'Keys and gestures',
    keys: [
      { keys: ['/'], text: 'Search the to-dos.' },
      { keys: ['Esc'], text: 'Close the details, a page or the search.' },
      { keys: ['⌘[', '⌘]'], text: 'Back and forward; Ctrl on Windows and Linux.' }
    ],
    items: [],
    after: 'The mouse’s back and forward buttons and a two-finger swipe do the same, in the pane under the pointer: to-dos or Notes.'
  },
  {
    id: 'agents',
    title: 'Working with agents',
    lead: 'Every to-do has an address such as `WEB-12`; click it in the details to copy it. Under **Agent** in the details:',
    items: [
      '**Start** opens an agent in a workspace with the to-do as its prompt; pick **Chat** to open it in Orca’s Chat UI, or **CLI** for a terminal. Chats need Orca’s CLI, as Send to session does.',
      '**Link a past session** ties in one you already ran, from Agent Session History or an Orca chat.',
      '**Send to session** hands the to-do to a running agent: pasted into a terminal agent’s prompt (another workspace is shown first), or posted into an Orca chat. Chats come from Orca’s CLI, so without it the menu lists terminals only.',
      '**Copy for agent** copies the same hand-off for anywhere else.',
      'Linked agents show their live state; click one to jump back or resume it.',
      'Status follows the agent: working → In progress, done → In review.',
      'An agent running in Orca can also claim a to-do itself, through the CLI on development loads.',
      'In a project connected to a folder, the hand-off names the to-do’s file. Files Todo Kanso cannot read show under the project in Manage projects; **Send to agent** or **Copy brief** has an agent convert them.',
      'A todo.txt in the folder or at the repo root shows there too; **Import** writes one file per task and leaves the original. Once an agent splits a list file, the original stays: list its name in `.kansoignore` and Todo Kanso stops reading it.',
      'Split a large to-do into sub-issues and hand each to its own agent; each hand-off names its parent.'
    ]
  },
  {
    id: 'files',
    title: 'To-dos as files',
    lead: 'A project can keep its to-dos in a folder of its repo: each `.md` file is one to-do, and Todo Kanso keeps both in sync. A file looks like this:',
    code: ['---', 'title: Fix login on Safari', 'status: ready', 'priority: high', '---', 'Done when Safari logs in.'],
    items: [
      'The lines between the `---` marks are the front matter: short `key: value` settings. Only `title` is needed; the text below is the description.',
      'To connect, click the folder button in the header, or **Connect folder** in Settings › Projects. Pick the project, its repo and a folder.',
      'Todo Kanso suggests folders that hold files with front matter, or are named like todos or tasks, plus `.kanso/todos` as a new one.',
      'A list file with many tasks shows to convert. Once an agent splits it, list its name in `.kansoignore` and Todo Kanso stops reading it.',
      'A todo.txt shows under the project too; **Import** writes one file per task and leaves the original.',
      '**Let an agent set it up** has an agent find your existing lists and turn them into files. The details of each to-do show its file under **File**, with **Open**.'
    ]
  },
  {
    id: 'practice',
    title: 'Good practice',
    items: [
      'One to-do per agent task, with the outcome in its description: the hand-off is all the agent gets.',
      'Use the address when you talk to an agent about a to-do.',
      'Notes for scratch, to-dos for work.',
      'Connect a project to a folder (the folder button in the header, or Settings › Projects › Connect folder) when its to-dos belong in the repo; press Refresh after agents edit them.',
      'Look over In review before you mark it Done.'
    ]
  },
  {
    id: 'agent-brief',
    title: 'For your agent',
    lead: 'Paste this into AGENTS.md, CLAUDE.md or an agent’s prompt.',
    items: []
  }
]

const ICONS: Record<string, string> = { expand: EXPAND_ICON, board: BOARD_ICON }
const text = (md: string): string => inline(md).replace(/\{(\w+)\}/g, (all, name: string) => (ICONS[name] ? `<span class="guide-icon">${ICONS[name]}</span>` : all))

/** One block per line, so a wrapped bullet hangs under its text. */
const codeHtml = (lines: readonly string[]): string =>
  `<pre class="guide-code"><code>${lines.map((l) => `<span class="gl${l.startsWith('- ') ? ' is-item' : ''}">${esc(l) || ' '}</span>`).join('')}</code></pre>`

function sectionHtml(s: Section, copied: Copied): string {
  const lead = s.lead ? `<p class="guide-lead">${text(s.lead)}</p>` : ''
  const code = s.code ? codeHtml(s.code) : ''
  const keys = s.keys
    ? `<ul class="guide-keys">${s.keys.map((k) => `<li><span class="guide-kbd">${k.keys.map((key) => `<kbd>${text(key)}</kbd>`).join('')}</span><span>${text(k.text)}</span></li>`).join('')}</ul>`
    : ''
  const items = s.items.length ? `<ul class="guide-list">${s.items.map((i) => `<li>${text(i)}</li>`).join('')}</ul>` : ''
  const after = s.after ? `<p class="guide-lead">${text(s.after)}</p>` : ''
  const brief =
    s.id === 'agent-brief'
      ? `<div class="guide-brief"><div class="guide-brief-bar"><span>markdown</span>${copyButton('copy-brief', 'text-btn guide-copy', 'Copy the instructions', `${COPY}Copy`, copied)}</div>${codeHtml(AGENT_BRIEF.trimEnd().split('\n'))}</div>`
      : ''
  return `<section class="guide-sec" id="g-${s.id}" aria-labelledby="g-${s.id}-h"><h2 class="guide-h" id="g-${s.id}-h">${s.title}</h2>${lead}${code}${keys}${items}${after}${brief}</section>`
}

/** `nav`: the page's way out (pageNavHtml); `copied`: the instructions' Copy feedback. */
export const guideHtml = (nav: string, copied: Copied): string =>
  `${nav}\n<h1 class="page-title">Guide</h1>\n<div class="guide">${GUIDE_SECTIONS.map((s) => sectionHtml(s, copied)).join('')}</div>`
