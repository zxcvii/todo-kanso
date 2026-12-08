// Controller for the panel and the board tab: renders view.ts and sends changes to the worker.
import {
  childrenOf,
  cyclePriority,
  handoffText,
  isAgentState,
  isDone,
  isStatus,
  isTagColor,
  matchesScope,
  moveTodo,
  normalizeLink,
  parsePatch,
  parseScope,
  parseTagColors,
  parseTodos,
  scopesOf,
  STORAGE_KEY,
  TAG_COLORS_KEY,
  tagColor,
  parentOf,
  removeChecklistItem,
  toggleChecklistItem,
  toggledStatus,
  unlinkSession,
  updateTodo,
  visibleTodos,
  type Filter,
  type PriorityFilter,
  type Scope,
  type Status,
  type TagColor,
  type TextField,
  type Todo
} from '../model'
import { NOTES_SETTING } from '../notes'
import { convertBrief, setupBrief } from '../convert'
import type { FolderSuggestion } from '../folders'
import {
  checkProjectName,
  cleanFolder,
  cleanProjectName,
  folderOwner,
  isConnected,
  parseProjects,
  projectColors,
  projectInfos,
  projectRepos,
  PROJECTS_KEY,
  randomProjectColor,
  removeProject,
  renameTodos,
  repoOwner,
  type Project,
  type ProjectInfo
} from '../projects'
import { FOLDER_STATUS_KEY, parseFolderStatuses, TODO_DIR, type FolderStatuses, type RefreshSummary } from '../todofile'
import { copyText } from './clipboard'
import { AGENT_BRIEF, guideHtml } from './guide'
import { continueList, lineEndOffset } from './markdown'
import {
  AGENTS,
  agentItems,
  agentName,
  boardHtml,
  detailsAgentHtml,
  detailsDatesHtml,
  canNest,
  detailsHtml,
  detailsLabelsHtml,
  detailsLinksHtml,
  detailsPriorityHtml,
  detailsStatusHtml,
  footHtml,
  headerHtml,
  CONVERT_MENU,
  CONNECT_AGENT,
  CONNECT_FOLDER,
  CONNECT_PROJECT,
  CONNECT_REPO,
  COPY_PROMPT,
  NEW_PROJECT,
  OTHER_FOLDER,
  connectAgentItems,
  connectFolderFor,
  connectFolderItems,
  connectPageHtml,
  connectProjectFor,
  connectProjectItems,
  connectRepoFor,
  connectRepoItems,
  detailsFileHtml,
  refreshOf,
  listHtml,
  parentItems,
  parentLinkHtml,
  markdownViewHtml,
  MANAGE_PROJECTS,
  newProjectHtml,
  pageNavHtml,
  paletteHtml,
  parseTagInput,
  filterNoteHtml,
  menuListHtml,
  priorityItems,
  priorityMenuHtml,
  projectActions,
  projectMark,
  projectMenu,
  projectRowsHtml,
  projectsPageHtml,
  repoItems,
  scopeItems,
  scopePickerHtml,
  recentItems,
  refChipHtml,
  runningItems,
  settingsHtml,
  subIssuesHtml,
  surfaceItems,
  tabsHtml,
  workspaceItems,
  type Agent,
  type Copied,
  type Layout,
  type MenuItem,
  type PastSession,
  type SubsMode,
  type RunningAgent,
  type SendNote,
  type Surface,
  type WorkspaceOption
} from './view'
import { back, canBack, canForward, current, currentId, forward, LIST, previous, prune, push, startHistory, type Entry, type History, type Page } from './history'
import type { NotesNav } from './notes'
import { morphTo, repaint } from './paint'
import { navPane, type Pane } from './panes'
import { startSwipe, swipeArmed, swipeDirection, swipeProgress, swipeWheel, type Direction } from './swipe'

/** Links in typed text, and the first word that is not one. */
function linksFrom(text: string): { urls: string[]; bad: string | null } {
  const words = text.split(/\s+/).filter(Boolean)
  const urls = words.flatMap((word) => normalizeLink(word) ?? [])
  return { urls, bad: words.find((word) => !normalizeLink(word)) ?? null }
}

export type Mode = 'panel' | 'board'

/** Persisted view preferences; `tabLayout` is the large view's own, so switching it leaves the panel alone. */
type Ui = { filter: Filter; appearance: 'light' | 'auto'; scope: Scope; layout: Layout; tabLayout: Layout; agent: Agent; surface: Surface; subs: SubsMode }
/** Menus that float under a typed field, which keeps focus and handles its own keys. */
const fieldMenu = (name: string | undefined): boolean => name === 'project' || name === 'parent'
const UI_KEY = 'ui'

const fieldsOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

function parseUi(value: unknown): Ui {
  const r = fieldsOf(value)
  return {
    filter: r.filter === 'backlog' || r.filter === 'done' || r.filter === 'all' ? r.filter : 'active',
    appearance: r.appearance === 'auto' ? 'auto' : 'light',
    scope: parseScope(r.scope),
    layout: r.layout === 'board' ? 'board' : 'list',
    tabLayout: r.tabLayout === 'list' ? 'list' : 'board',
    agent: AGENTS.find((a) => a === r.agent) ?? 'omp',
    surface: r.surface === 'chat' ? 'chat' : 'cli',
    subs: r.subs === 'parent' ? 'parent' : 'status'
  }
}

function parseWorkspaces(value: unknown): { workspaces: WorkspaceOption[]; focused: string | null } {
  const r = fieldsOf(value)
  const workspaces = (Array.isArray(r.workspaces) ? r.workspaces : []).flatMap((item: unknown): WorkspaceOption[] => {
    const w = fieldsOf(item)
    return typeof w.id === 'string' && typeof w.name === 'string'
      ? [{ id: w.id, name: w.name, branch: typeof w.branch === 'string' ? w.branch : null }]
      : []
  })
  return { workspaces, focused: typeof r.focused === 'string' ? r.focused : null }
}

function parseRecent(value: unknown): PastSession[] {
  return (Array.isArray(value) ? value : []).flatMap((item: unknown): PastSession[] => {
    const r = fieldsOf(item)
    if (typeof r.sessionId !== 'string') return []
    return [
      {
        sessionId: r.sessionId,
        agent: typeof r.agent === 'string' ? r.agent : '',
        title: typeof r.title === 'string' ? r.title : '',
        updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : 0,
        running: r.running === true,
        chat: r.chat === true
      }
    ]
  })
}

/** The repos open in Orca, as `workspaces.list` names them (`project`), each once. */
function parseRepos(value: unknown): string[] {
  const list = fieldsOf(value).workspaces
  const names = (Array.isArray(list) ? list : []).flatMap((item: unknown): string[] => {
    const project = fieldsOf(item).project
    return typeof project === 'string' && project ? [project] : []
  })
  return [...new Set(names)].sort((a, b) => a.localeCompare(b))
}

/** The `projects.folders` suggestions; malformed entries are dropped. */
function parseSuggestions(value: unknown): FolderSuggestion[] {
  if (!Array.isArray(value)) return []
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return value.flatMap((v) => {
    const s = fieldsOf(v)
    return typeof s.path === 'string' ? [{ path: s.path, files: num(s.files), todos: num(s.todos), kanso: num(s.kanso), convert: num(s.convert) }] : []
  })
}

/** What a connect read, from its reply; missing counts are 0. */
function parseSummary(value: unknown): RefreshSummary {
  const s = fieldsOf(value)
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const errors = (Array.isArray(s.errors) ? s.errors : []).flatMap((e: unknown) => {
    const f = fieldsOf(e)
    return typeof f.file === 'string' && typeof f.error === 'string' ? [{ file: f.file, error: f.error }] : []
  })
  return { added: num(s.added), updated: num(s.updated), removed: num(s.removed), errors }
}

function parseRunning(value: unknown): RunningAgent[] {
  return (Array.isArray(value) ? value : []).flatMap((item: unknown): RunningAgent[] => {
    const r = fieldsOf(item)
    const terminalId = typeof r.terminalId === 'string' && r.terminalId ? r.terminalId : null
    const chatId = typeof r.chatId === 'string' && r.chatId ? r.chatId : null
    if ((!terminalId && !chatId) || !isAgentState(r.state)) return []
    return [
      {
        terminalId,
        chatId,
        agent: typeof r.agent === 'string' ? r.agent : null,
        title: typeof r.title === 'string' ? r.title : null,
        state: r.state,
        workspace: typeof r.workspace === 'string' ? r.workspace : '',
        branch: typeof r.branch === 'string' ? r.branch : null
      }
    ]
  })
}

const parsePriority = (v: unknown): PriorityFilter =>
  v === 'high' || v === 'med' || v === 'low' || v === 'none' ? v : 'any'

function element<T extends HTMLElement>(selector: string, root: ParentNode = document): T {
  const found = root.querySelector<T>(selector)
  if (!found) throw new Error(`page markup is missing ${selector}`)
  return found
}

const isTextField = (v: unknown): v is TextField => v === 'description' || v === 'notes'

/** Typing goes to inputs, textareas and the markdown editor. */
const isTyping = (el: EventTarget | null): boolean =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)

/** No wheel events for this long: the fingers rest or have lifted without momentum (see the swipe handler). */
const SWIPE_IDLE_MS = 300
const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent)

/** Whether something under the pointer can still scroll horizontally that way; then the swipe is its. */
function scrollsAlong(target: EventTarget | null, sign: number): boolean {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth) continue
    const overflow = getComputedStyle(el).overflowX
    const scrollable = el === document.scrollingElement ? overflow !== 'hidden' && overflow !== 'clip' : overflow === 'auto' || overflow === 'scroll'
    if (scrollable && (sign < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return true
  }
  return false
}

/** `notes`: the panel's Notes pane, whose own back and forward get the swipes, keys and mouse buttons aimed at it. */
export function startApp(mode: Mode, notes?: NotesNav): void {
  const head = element('#head')
  const errorBar = element('#error')
  const detailsView = element('#details-view')
  const addInput = element<HTMLInputElement>('#add')
  const searchRow = element('#search-row')
  const searchInput = element<HTMLInputElement>('#search')
  const priorityMenu = element('#priority-menu')
  const filterNote = element('#filter-note')
  const board = element('#board')
  // Panel only.
  const listView = document.querySelector<HTMLElement>('#list-view')
  const tabs = document.querySelector<HTMLElement>('#tabs')
  const list = document.querySelector<HTMLElement>('#list')
  const foot = document.querySelector<HTMLElement>('#foot')
  // Board tab only.
  const scrim = document.querySelector<HTMLElement>('#scrim')

  let todos: Todo[] = []
  let colors: Record<string, TagColor> = {}
  let ui: Ui = parseUi(null)
  let query = ''
  /** Not persisted; resets on a new focus. */
  let priority: PriorityFilter = 'any'
  /** The open menu and its keyboard-highlighted item. */
  let menu: { name: string; active: number } | null = null
  let searching = false
  /** Follows the current view of `history`. */
  let selectedId: string | null = null
  /** Back/forward through the list and details views. */
  let history: History = startHistory()
  let confirmingClear = false
  let paletteTag: string | null = null
  let editing: TextField | null = null
  let caretLine: number | null = null
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  /** In-flight writes; storage echoes wait for them. */
  let pending = 0
  let staleWhilePending = false
  /** The Agent section's lists, loaded per details opening; null while loading. */
  let workspaceList: { workspaces: WorkspaceOption[]; focused: string | null } | null = null
  let recent: PastSession[] | null = null
  /** The picked Start workspace; the focused one until then. */
  let startIn: string | null = null
  let startingId: string | null = null
  /** Drops answers meant for an earlier details opening. */
  let agentLoads = 0
  /** The Send menu's agents, loaded each time it opens; null while loading. */
  let running: RunningAgent[] | null = null
  let sendingId: string | null = null
  /** The last send's outcome, a quiet line that fades. */
  let sendNote: SendNote | null = null
  let noteTimer: ReturnType<typeof setTimeout> | undefined
  /** The project (lower-case) whose todo.txt import runs or just finished; `importFile` while running. */
  let importFor: string | null = null
  let importFile: string | null = null
  /** Copy feedback in the details. */
  let copied: { what: 'ref' | 'handoff' | 'brief' | 'convert'; result: Copied } | null = null
  let copiedTimer: ReturnType<typeof setTimeout> | undefined
  /** Each connected folder's last read, by lower-case project. */
  let statuses: FolderStatuses = {}
  let refreshing = false
  /** The open to-do's .md path, asked once per id and ref (which name the file). */
  let todoFile: { id: string; ref: string; file: Promise<string | null> } | null = null
  /** `notes.enabled`, shown on the Settings page. */
  let notesEnabled = true
  /** Project records: colours, linked repos, and the projects without to-dos. */
  let projects: Project[] = []
  /** The repos open in Orca, for a project's Repository menu; null until loaded. */
  let repos: string[] | null = null
  /** Manage projects: the open row menu shows its Repository list. */
  let repoMenu = false
  /** The Connect page: the picks (null for the prefill), its inline fields, the request running and what Connect read. */
  let connectPage: {
    project: string | null
    naming: boolean
    repo: string | null
    folder: string | null
    otherField: boolean
    busy: 'connect' | 'setup' | null
    result: { read: RefreshSummary; written: number } | null
  } | null = null
  /** The folder scan of one project in one repo; null while scanning. */
  let folderScan: { key: string; list: FolderSuggestion[] | null } | null = null
  /** The Guide section to scroll to once it shows. */
  let guideSection: string | null = null
  /** The open to-do's file, once known; null for one kept only in Kanso. */
  let shownFile: { id: string; path: string | null } | null = null
  /** The lower-case project showing its files to convert. */
  let problemsOpen: string | null = null
  let convertSending = false
  /** Lower-case names of the project being renamed, showing its palette, or asking to be deleted. */
  let renaming: string | null = null
  let projectPalette: string | null = null
  let confirmingProject: string | null = null
  /** The colour of the new project being named, or null when + New project shows. */
  let adding: TagColor | null = null
  /** To-dos just ticked done, still shown under the status they had (see `toggle`). */
  const leaving = new Map<string, Status>()
  const leaveTimers = new Map<string, ReturnType<typeof setTimeout>>()

  const findTodo = (id: string | null | undefined): Todo | undefined => todos.find((t) => t.id === id)
  const selected = (): Todo | undefined => findTodo(selectedId)

  /** Last HTML per region, so unchanged regions are left alone. */
  const drawn = new WeakMap<HTMLElement, string>()
  function paint(el: HTMLElement, html: string): void {
    if (drawn.get(el) === html) return
    repaint(el, html)
    drawn.set(el, html)
  }

  const scoped = (): Todo[] => {
    const repoOf = projectRepos(projects)
    return todos.filter((t) => matchesScope(t, ui.scope, repoOf))
  }
  const page = (): Page | null => {
    const { kind } = current(history)
    return kind === 'settings' || kind === 'projects' || kind === 'guide' || kind === 'connect' ? kind : null
  }

  const layoutNow = (): Layout => (mode === 'panel' ? ui.layout : ui.tabLayout)
  const listFilter = (): Filter => (layoutNow() === 'board' ? 'all' : ui.filter)
  const projectInput = (): HTMLInputElement | null => detailsView.querySelector<HTMLInputElement>('#d-project')

  function menuOf(name: string): { items: MenuItem[]; current: string; empty?: string } {
    if (name === 'scope') return { items: scopeItems(todos, ui.scope, projects), current: ui.scope }
    if (name === 'link-session') {
      const todo = selected()
      return { items: todo ? recentItems(todo, recent ?? [], Date.now()) : [], current: '' }
    }
    if (name === 'send-session') return { items: runningItems(running ?? []), current: '' }
    if (name === 'surface') return { items: surfaceItems(), current: ui.surface }
    if (name === 'parent') {
      const todo = selected()
      const typed = detailsView.querySelector<HTMLInputElement>('#d-parent-find')?.value ?? ''
      return { items: todo ? parentItems(todos, todo, typed) : [], current: '' }
    }
    if (name === CONNECT_PROJECT) return { items: connectProjectItems(projects), current: connectPicks().p?.name ?? '' }
    if (name === CONNECT_REPO) {
      const { p, repo } = connectPicks()
      return { items: connectRepoItems(repos ?? [], p, projects), current: repo ?? '' }
    }
    if (name === CONNECT_FOLDER) {
      const { p, repo, folder, list } = connectPicks()
      return { items: connectFolderItems(list, folder, p, repo, projects), current: folder ?? '' }
    }
    if (name === CONNECT_AGENT) return { items: connectAgentItems(running ?? []), current: '' }
    if (name.startsWith('proj:')) {
      const p = projects.find((r) => projectMenu(r.name) === name)
      if (!p) return { items: [], current: '' }
      return repoMenu ? { items: repoItems(p, repos, projects), current: `repo:${p.repo ?? ''}` } : { items: projectActions(p), current: '' }
    }
    // Project suggestions, narrowed by what is typed.
    const typed = (projectInput()?.value ?? '').trim().toLowerCase()
    const items = scopesOf(todos, projects)
      .projects.filter((p) => p.name.toLowerCase().includes(typed))
      .map((p) => ({ value: p.name, label: p.name }))
    return { items, current: selected()?.project ?? '' }
  }

  function render(): void {
    document.documentElement.dataset.appearance = ui.appearance
    // Deleted to-dos leave the history; an open one goes back to the view before it.
    const live = prune(history, (id) => Boolean(findTodo(id)))
    if (live !== history) return navigate(live)
    // Reopened, moved or deleted meanwhile: no longer held.
    for (const id of leaving.keys()) {
      const held = findTodo(id)
      if (!held || !isDone(held)) release(id)
    }
    const inScope = scoped()
    const showProject = !ui.scope.startsWith('project:')
    const asBoard = layoutNow() === 'board'
    const scopeActive = menu?.name === 'scope' ? menu.active : null
    const refresh = refreshOf(projects, refreshing)
    const shownPage = page()
    const scopeHtml = scopePickerHtml(todos, ui.scope, scopeActive !== null, scopeActive ?? -1, projects)
    const lit = shownPage === 'guide' || shownPage === 'connect' ? shownPage : shownPage ? 'settings' : null
    paint(head, headerHtml(inScope, ui.appearance, searching, scopeHtml, layoutNow(), refresh, lit, mode === 'panel'))
    searchRow.hidden = !searching
    const todo = selected()
    detailsView.hidden = !todo && !shownPage
    if (scrim) scrim.hidden = detailsView.hidden
    if (shownPage) renderPage(shownPage)
    else if (todo) renderDetails(todo)
    const marks = projectColors(projects)
    const filter = listFilter()
    const priorityActive = menu?.name === 'priority' ? menu.active : null
    paint(priorityMenu, priorityMenuHtml(inScope, filter, priority, priorityActive !== null, priorityActive ?? -1))
    const note = filterNoteHtml(
      visibleTodos(inScope, filter, query, priority).length,
      visibleTodos(inScope, filter, query, 'any').length,
      priority
    )
    paint(filterNote, note)
    filterNote.hidden = note === ''
    board.hidden = !asBoard
    if (asBoard) paint(board, boardHtml(inScope, query, priority, colors, showProject, leaving, marks, todos))
    if (listView && tabs && list && foot) {
      // The panel swaps the list for the details; the board tab's details are a drawer over it.
      listView.hidden = mode === 'panel' ? !detailsView.hidden : asBoard
      tabs.hidden = asBoard
      list.hidden = asBoard
      if (mode === 'panel' && !detailsView.hidden) return
      paint(tabs, tabsHtml(inScope, ui.filter))
      // A focused project not yet connected offers a folder when it has no to-dos.
      const focused = ui.scope.startsWith('project:') ? projects.find((p) => `project:${p.name}`.toLowerCase() === ui.scope.toLowerCase()) : undefined
      const offer = focused && !isConnected(focused) ? focused.name : null
      paint(list, listHtml(inScope, ui.filter, query, priority, colors, showProject, leaving, marks, ui.subs === 'parent', todos, offer))
      const footer = asBoard ? '' : footHtml(inScope.filter((t) => t.status === 'done').length, confirmingClear)
      paint(foot, footer)
      foot.hidden = footer === ''
    }
  }

  /** Settings, the Guide and Connect change in place, so a switch slides and Copy crossfades; Manage projects and Connect keep a name being typed. */
  function renderPage(kind: Page): void {
    const before = previous(history)?.kind
    const from = kind !== 'settings' && before === 'settings' ? 'Settings' : kind === 'connect' && before === 'projects' ? 'Projects' : null
    const nav = pageNavHtml(mode, from)
    const key = `page:${kind}:${from}`
    const fresh = detailsView.dataset.id !== key
    if (fresh) detailsView.dataset.id = key
    if (kind === 'settings' || kind === 'guide' || kind === 'connect') {
      const typing = detailsView.querySelector('#c-new, #c-folder')
      if (!fresh && typing && document.activeElement === typing) return
      const html =
        kind === 'guide'
          ? guideHtml(nav, copied?.what === 'brief' ? copied.result : null)
          : kind === 'connect'
            ? connectHtml(nav)
            : settingsHtml({ notes: notesEnabled, projects: projects.length, subs: ui.subs, appearance: ui.appearance }, nav)
      if (fresh) {
        detailsView.innerHTML = html
        // A long page starts at its top, wherever the view before was scrolled.
        if (kind === 'guide' && !guideSection) for (const el of mode === 'board' ? [detailsView] : [document.scrollingElement, document.getElementById('top')]) el?.scrollTo(0, 0)
      } else if (drawn.get(detailsView) !== html) morphTo(detailsView, html)
      drawn.set(detailsView, html)
      if (kind === 'guide' && guideSection) {
        detailsView.querySelector(`#g-${CSS.escape(guideSection)}`)?.scrollIntoView({ block: 'start', behavior: fresh || reducedMotion.matches ? 'auto' : 'smooth' })
        guideSection = null
      }
      return
    }
    if (fresh) detailsView.innerHTML = projectsPageHtml(nav)
    const rows = element('#p-rows', detailsView)
    const field = rows.querySelector('#p-rename')
    if (!(renaming && field && document.activeElement === field)) {
      const open = menu?.name.startsWith('proj:') ? { ...menu, ...menuOf(menu.name) } : null
      const convert = {
        open: true,
        running,
        active: menu?.name === CONVERT_MENU ? menu.active : null,
        sending: convertSending,
        copied: copied?.what === 'convert' ? copied.result : null,
        note: sendNote
      }
      paint(
        rows,
        projectRowsHtml({
          projects: infos(),
          menu: open,
          renaming,
          palette: projectPalette,
          confirming: confirmingProject,
          problems: problemsOpen,
          convert,
          importing: importFor ? { name: importFor, view: { busy: importFile, note: sendNote } } : null
        })
      )
    }
    paint(element('#p-add', detailsView), newProjectHtml(adding))
  }

  /** The Connect page's project, repo and folder: the picks, else the prefill; `list` is the folder scan, null while scanning. */
  function connectPicks(): { p: Project | null; repo: string | null; folder: string | null; list: FolderSuggestion[] | null } {
    const c = connectPage
    const p = projects.find((r) => r.name.toLowerCase() === c?.project?.toLowerCase()) ?? null
    const repo = c?.repo ?? connectRepoFor(p, repos)
    const list = p && repo && folderScan?.key === `${p.name.toLowerCase()}\n${repo}` ? folderScan.list : null
    return { p, repo, folder: c?.folder ?? connectFolderFor(p, repo, list), list }
  }

  function connectHtml(nav: string): string {
    const c = connectPage
    const { p, repo, folder, list } = connectPicks()
    if (p && repo && list === null) scanFolders(p, repo)
    const key = p?.name.toLowerCase() ?? null
    const convert =
      key && problemsOpen === key
        ? { open: true, running, active: menu?.name === CONVERT_MENU ? menu.active : null, sending: convertSending, copied: copied?.what === 'convert' ? copied.result : null, note: null }
        : null
    return connectPageHtml(
      {
        projects,
        project: p ? (infos().find((i) => i.name === p.name) ?? null) : null,
        naming: c?.naming ?? false,
        repo,
        repos,
        folder,
        suggestions: list,
        otherField: c?.otherField ?? false,
        menu: menu?.name.startsWith('connect-') ? menu : null,
        running,
        busy: c?.busy ?? null,
        result: c?.result ?? null,
        convert,
        note: sendNote
      },
      nav
    )
  }

  /** The page as opened for `project`, else for the focused one. */
  const freshConnect = (project: string | null): NonNullable<typeof connectPage> => ({
    project: connectProjectFor(projects, project, ui.scope)?.name ?? null,
    naming: false,
    repo: null,
    folder: null,
    otherField: false,
    busy: null,
    result: null
  })

  function renderDetails(todo: Todo): void {
    if (detailsView.dataset.id !== todo.id) {
      detailsView.dataset.id = todo.id
      detailsView.innerHTML = detailsHtml(todo, mode)
      editing = null
    }
    const title = element<HTMLTextAreaElement>('#d-title', detailsView)
    paint(element('#d-ref', detailsView), refChipHtml(todo.ref, copied?.what === 'ref' ? copied.result : null))
    // Ready before a click on Copy for agent; the File row shows once it is known.
    void fileFor(todo).then((path) => {
      if (selectedId !== todo.id || (shownFile?.id === todo.id && shownFile.path === path)) return
      shownFile = { id: todo.id, path }
      render()
    })
    const record = todo.project ? projects.find((r) => r.name.toLowerCase() === todo.project?.toLowerCase()) : undefined
    const file = detailsFileHtml(todo, record, shownFile?.id === todo.id ? shownFile.path : null)
    paint(element('#d-file', detailsView), file)
    element('#d-file-row', detailsView).hidden = file === ''
    if (document.activeElement !== title && title.value !== todo.title) title.value = todo.title
    autosize(title)
    paint(element('#d-status', detailsView), detailsStatusHtml(todo))
    paint(element('#d-priority', detailsView), detailsPriorityHtml(todo))
    if (paletteTag && !todo.tags.includes(paletteTag)) paletteTag = null
    paint(element('#d-labels', detailsView), detailsLabelsHtml(todo, colors, paletteTag))
    paint(element('#d-links', detailsView), detailsLinksHtml(todo))
    const project = element<HTMLInputElement>('#d-project', detailsView)
    if (document.activeElement !== project) project.value = todo.project ?? ''
    paint(element('#d-project-dot', detailsView), todo.project ? projectMark(todo.project, projectColors(projects)) : '')
    const suggesting = menu?.name === 'project' ? menu.active : null
    const suggestions = suggesting === null ? [] : menuOf('project').items
    paint(
      element('#d-project-menu', detailsView),
      suggestions.length ? menuListHtml('project', suggestions, todo.project ?? '', suggesting ?? -1) : ''
    )
    project.setAttribute('aria-expanded', String(suggestions.length > 0))
    paint(element('#d-palette', detailsView), paletteTag ? paletteHtml(paletteTag, tagColor(paletteTag, colors)) : '')
    paint(element('#d-dates', detailsView), detailsDatesHtml(todo, Date.now()))
    paint(
      element('#d-agent', detailsView),
      detailsAgentHtml(
        todo,
        {
          workspaces: workspaceList?.workspaces ?? null,
          workspaceId: startWorkspace(),
          agent: ui.agent,
          surface: ui.surface,
          starting: startingId === todo.id,
          recent,
          menu,
          running,
          sending: sendingId === todo.id,
          note: sendNote,
          copied: copied?.what === 'handoff' ? copied.result : null
        },
        Date.now()
      )
    )
    const parent = parentOf(todos, todo)
    const children = childrenOf(todos, todo.id)
    element('#d-subs-wrap', detailsView).hidden = parent !== null
    paint(element('#d-subs', detailsView), parent ? '' : subIssuesHtml(todo, children))
    element('#d-parent-row', detailsView).hidden = !parent && children.length > 0
    paint(element('#d-parent', detailsView), parent ? parentLinkHtml(parent) : '')
    const find = element<HTMLInputElement>('#d-parent-find', detailsView)
    find.hidden = parent !== null
    const picking = menu?.name === 'parent' ? menu.active : null
    paint(element('#d-parent-menu', detailsView), picking === null ? '' : menuListHtml('parent', menuOf('parent').items, '', picking, 'No to-dos to pick'))
    find.setAttribute('aria-expanded', String(picking !== null))
    for (const field of ['description', 'notes'] as const) renderField(todo, field)
  }

  /** Never redrawn while being edited. */
  function renderField(todo: Todo, field: TextField): void {
    const box = element(`#d-${field}`, detailsView)
    if (editing !== field) {
      paint(box, markdownViewHtml(field, todo[field], todo.parentId === null))
      return
    }
    if (box.querySelector('textarea')) return
    // Start from the rendered height so the resize animates.
    const height = box.getBoundingClientRect().height
    drawn.delete(box)
    const area = document.createElement('textarea')
    area.className = 'md-editor'
    area.value = todo[field]
    area.placeholder = field === 'description' ? 'Write a description… Markdown and - [ ] checklists work.' : 'Notes…'
    area.setAttribute('aria-label', field === 'description' ? 'Description' : 'Notes')
    area.style.height = `${height}px`
    box.replaceChildren(area)
    autosize(area)
    area.focus()
    const at = caretLine === null ? area.value.length : lineEndOffset(area.value, caretLine)
    area.setSelectionRange(at, at)
  }

  /** Fits a textarea to its text. */
  function autosize(area: HTMLTextAreaElement): void {
    const current = area.style.height
    area.style.height = 'auto'
    const target = `${area.scrollHeight}px`
    if (current && current !== target) {
      area.style.height = current
      void area.offsetHeight // commit the old height for the transition
    }
    area.style.height = target
  }

  function startWorkspace(): string | null {
    if (!workspaceList) return null
    const ids = workspaceList.workspaces.map((w) => w.id)
    return [startIn, workspaceList.focused].find((id) => id !== null && ids.includes(id)) ?? ids[0] ?? null
  }

  /** Once per details opening, for the Start menu. */
  function loadWorkspaces(): void {
    const load = ++agentLoads
    workspaceList = null
    recent = null
    startIn = null
    orca.plugin.request('workspaces.list').then(
      (result) => {
        if (load !== agentLoads) return
        workspaceList = parseWorkspaces(result)
        render()
      },
      (error: unknown) => {
        if (load !== agentLoads) return
        workspaceList = { workspaces: [], focused: null }
        showError(error instanceof Error ? error.message : 'Could not list the workspaces.')
        render()
      }
    )
  }

  /** Each time the Link menu opens, for the Start workspace. */
  function loadRecent(): void {
    const load = agentLoads
    const workspaceId = startWorkspace()
    recent = null
    orca.plugin.request('sessions.recent', workspaceId ? { workspaceId } : {}).then(
      (result) => {
        if (load !== agentLoads || workspaceId !== startWorkspace()) return
        recent = parseRecent(result)
        render()
      },
      (error: unknown) => {
        if (load !== agentLoads) return
        recent = []
        showError(error instanceof Error ? error.message : 'Could not list the past sessions.')
        render()
      }
    )
  }

  /** Each time the Send menu opens. */
  function loadRunning(): void {
    const load = agentLoads
    running = null
    orca.plugin.request('agents.running').then(
      (result) => {
        if (load !== agentLoads) return
        running = parseRunning(result)
        render()
      },
      (error: unknown) => {
        if (load !== agentLoads) return
        running = []
        say(error instanceof Error ? error.message : 'Could not list the running agents.', true)
      }
    )
  }

  /** Sends the hand-off to a running agent — a chat through Orca's CLI, a terminal by paste; the worker links the session. */
  function send(todo: Todo, target: string): void {
    const load = agentLoads
    const agent = running?.find((a) => (a.chatId ?? a.terminalId) === target)
    const name = agent?.chatId ? agent.title?.trim() || agentName(agent.agent ?? null) : agentName(agent?.agent ?? null)
    const request: Record<string, string> = agent?.chatId ? { id: todo.id, chatId: agent.chatId } : { id: todo.id, terminalId: target }
    sendingId = todo.id
    render()
    orca.plugin
      .request('todos.send', request)
      .then(
        () => load === agentLoads && say(`Sent to ${name}`, false),
        (error: unknown) => load === agentLoads && say(error instanceof Error ? error.message : `Could not send to ${name}.`, true)
      )
      .finally(() => {
        sendingId = null
        render()
      })
  }

  const NOTE_MS = 3000
  const NOTE_FADE_MS = 200
  /** A quiet line under Send that fades out after a while; errors stay longer. */
  function say(text: string, error: boolean): void {
    clearTimeout(noteTimer)
    sendNote = { text, error, leaving: false }
    render()
    noteTimer = setTimeout(
      () => {
        if (sendNote) sendNote = { ...sendNote, leaving: true }
        render()
        noteTimer = setTimeout(() => {
          sendNote = null
          render()
        }, NOTE_FADE_MS)
      },
      error ? NOTE_MS * 2 : NOTE_MS
    )
  }

  const COPIED_MS = 1500
  function flashCopied(what: 'ref' | 'handoff' | 'brief' | 'convert', ok: boolean): void {
    clearTimeout(copiedTimer)
    copied = { what, result: ok ? 'ok' : 'failed' }
    render()
    copiedTimer = setTimeout(() => {
      copied = null
      render()
    }, COPIED_MS)
  }

  /** The to-do's .md path when its project is connected to a folder, else null. */
  function fileFor(todo: Todo): Promise<string | null> {
    const p = todo.project ? projects.find((r) => r.name.toLowerCase() === todo.project?.toLowerCase()) : undefined
    if (!p || !isConnected(p)) return Promise.resolve(null)
    if (todoFile?.id !== todo.id || todoFile.ref !== todo.ref) {
      const file = orca.plugin.request('todos.get', { id: todo.id }).then(
        (result) => {
          const path = fieldsOf(result).file
          return typeof path === 'string' ? path : null
        },
        () => null
      )
      todoFile = { id: todo.id, ref: todo.ref, file }
    }
    return todoFile.file
  }

  async function readSettings(): Promise<void> {
    notesEnabled = (await orca.settings.get(NOTES_SETTING)) !== false
    render()
  }

  /** Optimistic; Orca's Settings and the Notes pane hear it through `onDidChange`. */
  function setSetting(key: typeof NOTES_SETTING, value: boolean): void {
    notesEnabled = value
    render()
    orca.settings.set(key, value).catch((error: unknown) => {
      showError(error instanceof Error ? error.message : 'The setting could not be saved.')
      void readSettings()
    })
  }

  /** Project records with their folder status. */
  const infos = (): ProjectInfo[] => projectInfos(projects, todos).map((p) => ({ ...p, sync: statuses[p.name.toLowerCase()] ?? null }))

  /** Scans the repo for folders that hold to-dos, once per project and repo. */
  function scanFolders(p: Project, repo: string): void {
    const key = `${p.name.toLowerCase()}\n${repo}`
    if (folderScan?.key === key) return
    folderScan = { key, list: null }
    orca.plugin.request('projects.folders', { name: p.name, repo }).then(
      (result) => {
        if (folderScan?.key !== key) return
        folderScan = { key, list: parseSuggestions(fieldsOf(result).suggestions) }
        render()
      },
      (error: unknown) => {
        if (folderScan?.key !== key) return
        folderScan = { key, list: [] }
        showError(error instanceof Error ? error.message : 'Could not scan the repository.')
        render()
      }
    )
  }

  /** A pick on the Connect page; New project… and Other folder… open their field. */
  function pickConnect(name: string, value: string): void {
    const c = connectPage
    if (!c) return render()
    if (name === CONNECT_AGENT) return value === COPY_PROMPT ? copySetup() : setup(value)
    if (value === NEW_PROJECT || value === OTHER_FOLDER) {
      connectPage = value === NEW_PROJECT ? { ...c, naming: true } : { ...c, otherField: true }
      render()
      const field = detailsView.querySelector<HTMLInputElement>(value === NEW_PROJECT ? '#c-new' : '#c-folder')
      field?.focus()
      field?.select()
      return
    }
    if (name === CONNECT_PROJECT) connectPage = { ...c, project: value, repo: null, folder: null }
    else if (name === CONNECT_REPO) connectPage = { ...c, repo: value, folder: null }
    else connectPage = { ...c, folder: value }
    render()
    focusTrigger(name)
  }

  /** Enter in New project…: creates it and picks it. */
  function commitConnectProject(field: HTMLInputElement): void {
    const name = createProject(field.value, randomProjectColor())
    if (!name || !connectPage) return
    connectPage = { ...connectPage, naming: false, project: name, repo: null, folder: null }
    render()
    focusTrigger(CONNECT_REPO)
  }

  /** Enter in Other folder…: a folder inside the repo. */
  function commitConnectFolder(field: HTMLInputElement): void {
    const folder = cleanFolder(field.value)
    if (typeof folder === 'object') return showError(`${folder.error[0].toUpperCase()}${folder.error.slice(1)}.`)
    if (!connectPage) return
    connectPage = { ...connectPage, otherField: false, folder }
    showError(null)
    render()
    focusTrigger(CONNECT_FOLDER)
  }

  /** Connect: links the repo, then reads and writes the folder; the page then shows what it read. */
  function connectGo(): void {
    const { p, repo, folder } = connectPicks()
    if (!connectPage || connectPage.busy || !p || !repo || !folder) return
    const owner = folderOwner(projects, repo, folder, p)
    if (owner) return showError(`${folder} is already connected to ${owner.name}.`)
    connectPage = { ...connectPage, busy: 'connect' }
    render()
    orca.plugin.request('projects.connect', { name: p.name, repo, folder }).then(
      (result) => connected(p, result),
      (error: unknown) => connectFailed(error instanceof Error ? error.message : 'Could not connect the folder.')
    )
  }

  /** Let an agent set it up: connects like Connect, then pastes the setup prompt into the agent. */
  function setup(terminalId: string): void {
    const { p, repo, folder } = connectPicks()
    if (!connectPage || connectPage.busy) return render()
    if (!p) {
      showError('Choose a project first.')
      return render()
    }
    const agent = agentName(running?.find((a) => a.terminalId === terminalId)?.agent ?? null)
    connectPage = { ...connectPage, busy: 'setup' }
    render()
    orca.plugin.request('projects.setup', { name: p.name, ...(repo ? { repo } : {}), ...(folder ? { folder } : {}), terminalId }).then(
      (result) => {
        connected(p, result)
        say(`Sent to ${agent}`, false)
      },
      (error: unknown) => connectFailed(error instanceof Error ? error.message : `Could not send to ${agent}.`)
    )
  }

  function connected(p: Project, result: unknown): void {
    const reply = fieldsOf(result)
    const read = parseSummary(reply.read)
    if (connectPage) connectPage = { ...connectPage, busy: null, result: { read, written: typeof reply.written === 'number' ? reply.written : 0 } }
    problemsOpen = read.errors.length ? p.name.toLowerCase() : null
    showError(null)
    void loadTodos()
  }

  function connectFailed(message: string): void {
    if (connectPage) connectPage = { ...connectPage, busy: null }
    showError(message)
    render()
  }

  /** Copy prompt: the setup prompt the agent would get. */
  function copySetup(): void {
    const { p, repo, folder } = connectPicks()
    if (!p || !repo) {
      showError('Choose a project and a repo first.')
      return render()
    }
    render()
    void copyText(setupBrief({ repo, folder: folder ?? TODO_DIR, project: p.name })).then((ok) => say(ok ? 'Prompt copied' : 'Could not copy the prompt.', !ok))
  }

  /** Back to In Kanso; no files are deleted. */
  function disconnect(p: Project): void {
    projects = projects.map((r) => (r === p ? { ...r, folder: null } : r))
    render()
    run(orca.plugin.request('projects.disconnect', { name: p.name }))
  }

  /** Pastes the conversion brief into a running agent. */
  function sendConvert(terminalId: string): void {
    const p = projects.find((r) => r.name.toLowerCase() === problemsOpen)
    if (!p) return render()
    const name = agentName(running?.find((a) => a.terminalId === terminalId)?.agent ?? null)
    convertSending = true
    importFor = null
    render()
    orca.plugin
      .request('projects.convert', { name: p.name, terminalId })
      .then(
        () => say(`Sent to ${name}`, false),
        (error: unknown) => say(error instanceof Error ? error.message : `Could not send to ${name}.`, true)
      )
      .finally(() => {
        convertSending = false
        render()
      })
  }

  /** Imports a todo.txt into the project's folder; the status reloads without it. */
  function importTodoTxt(name: string, file: string): void {
    if (importFile) return
    importFor = name.toLowerCase()
    importFile = file
    render()
    orca.plugin
      .request('projects.importTodoTxt', { name, file })
      .then(
        (result) => {
          const n = fieldsOf(result).written
          const written = typeof n === 'number' ? n : 0
          showError(null)
          say(`Imported ${written} to-do${written === 1 ? '' : 's'}`, false)
        },
        (error: unknown) => {
          importFor = null
          showError(error instanceof Error ? error.message : `Could not import ${file}.`)
        }
      )
      .finally(() => {
        importFile = null
        render()
      })
  }

  /** Copy brief: the same brief Send to agent pastes. */
  function copyConvert(): void {
    const p = projects.find((r) => r.name.toLowerCase() === problemsOpen)
    const problems = p ? (statuses[p.name.toLowerCase()]?.problems ?? []) : []
    if (!p || !isConnected(p) || problems.length === 0) return
    const brief = convertBrief({ repo: p.repo, folder: p.folder, project: p.name, files: problems })
    void copyText(brief).then((ok) => flashCopied('convert', ok))
  }

  /** Once per Manage projects opening, for the Repository menus. */
  function loadRepos(): void {
    repos = null
    orca.plugin.request('workspaces.list').then(
      (result) => {
        repos = parseRepos(result)
        render()
      },
      () => {
        repos = []
        render()
      }
    )
  }

  /** Optimistic: shows the change (a rename moves its to-dos and the focus on it), then sends it. */
  function changeProject(name: string, patch: { rename?: string; color?: TagColor; repo?: string | null }): void {
    const p = projects.find((r) => r.name === name)
    if (!p) return
    const next: Project = { ...p, name: patch.rename ?? p.name, color: patch.color ?? p.color, repo: patch.repo === undefined ? p.repo : patch.repo }
    projects = projects.map((r) => (r === p ? next : r))
    if (patch.rename) {
      todos = renameTodos(todos, p.name, patch.rename)
      if (ui.scope.toLowerCase() === `project:${p.name.toLowerCase()}`) saveUi({ scope: `project:${patch.rename}` })
    }
    render()
    run(orca.plugin.request('projects.update', { name, ...patch }))
  }

  /** Enter keeps the field open on a taken name; leaving it gives the rename up. */
  function commitRename(field: HTMLInputElement, keepOnError: boolean): void {
    const p = projects.find((r) => r.name === field.dataset.tag)
    const name = cleanProjectName(field.value)
    const checked = p && name ? checkProjectName(projects, name, p) : null
    if (typeof checked === 'string') {
      showError(`${checked[0].toUpperCase()}${checked.slice(1)}.`)
      if (keepOnError) return
    }
    renaming = null
    if (p && checked && typeof checked === 'object' && checked.name !== p.name) changeProject(p.name, { rename: checked.name })
    else render()
    if (keepOnError) focusTrigger(projectMenu(typeof checked === 'object' && checked ? checked.name : (p?.name ?? '')))
  }

  /** Adds a project with `color`; null (and why, in the error bar) when the name is empty or taken. */
  function createProject(typed: string, color: TagColor): string | null {
    const name = cleanProjectName(typed)
    if (!name) return null
    const checked = checkProjectName(projects, name)
    if (typeof checked === 'string') {
      showError(`${checked[0].toUpperCase()}${checked.slice(1)}.`)
      return null
    }
    projects = [...projects, { name: checked.name, color, repo: null, folder: null, createdAt: Date.now() }]
    run(orca.plugin.request('projects.add', { name: checked.name, color }))
    return checked.name
  }

  /** Creates the project with the colour its mark shows; a taken name keeps the field open. */
  function commitNew(field: HTMLInputElement): void {
    if (!adding || !createProject(field.value, adding)) return
    adding = null
    render()
    detailsView.querySelector<HTMLElement>('.proj-add')?.focus()
  }

  function deleteProject(name: string): void {
    const p = projects.find((r) => r.name === name)
    confirmingProject = null
    if (!p) return render()
    const removed = removeProject(todos, projects, p)
    todos = removed.todos
    projects = removed.projects
    if (ui.scope.toLowerCase() === `project:${p.name.toLowerCase()}`) saveUi({ scope: 'all' })
    render()
    run(orca.plugin.request('projects.remove', { name }))
  }

  /** A pick in a project's ⋯ menu; Repository and Folder turn the same menu into their lists. */
  function pickProject(name: string, value: string): void {
    const p = projects.find((r) => projectMenu(r.name) === name)
    if (!p) return render()
    const key = p.name.toLowerCase()
    if (value === 'rename') {
      renaming = key
      render()
      const field = detailsView.querySelector<HTMLInputElement>('#p-rename')
      field?.focus()
      field?.select()
    } else if (value === 'color') {
      projectPalette = projectPalette === key ? null : key
      render()
      detailsView.querySelector<HTMLElement>('.proj-list .swatch.is-on')?.focus()
    } else if (value === 'delete') {
      confirmingProject = key
      render()
      detailsView.querySelector<HTMLElement>('.proj-row.is-confirm .text-btn')?.focus()
    } else if (value === 'repo') {
      repoMenu = true
      const { items, current } = menuOf(name)
      menu = { name, active: items.findIndex((i) => i.value === current) }
      if (repos === null) loadRepos()
      render()
      focusTrigger(name)
    } else if (value.startsWith('repo:')) {
      const repo = value.slice('repo:'.length) || null
      const owner = repo ? repoOwner(projects, repo, p) : undefined
      if (owner) {
        showError(`${repo} is already linked to ${owner.name}.`)
        render()
      } else changeProject(p.name, { repo })
      focusTrigger(name)
    } else if (value === 'folder') {
      openPage('connect', p.name)
    } else if (value === 'disconnect') {
      disconnect(p)
      focusTrigger(name)
    }
  }

  const SPIN_MS = 700
  /** Reads the connected folders; the icon turns until they are in, ending on a whole turn. */
  function refresh(): void {
    if (refreshing) return
    refreshing = true
    const began = performance.now()
    render()
    let unread = ''
    const read = orca.plugin.request('todos.refresh').then((summary) => {
      const errors = fieldsOf(summary).errors
      if (Array.isArray(errors) && errors.length) {
        const connected = projects.filter(isConnected)
        const where = connected.length === 1 ? ` in ${connected[0].folder}` : ''
        unread = `${errors.length} file${errors.length === 1 ? '' : 's'}${where} need${errors.length === 1 ? 's' : ''} converting: see Projects`
      }
    })
    const settled = read.finally(
      () => new Promise<void>((resolve) => setTimeout(resolve, SPIN_MS - ((performance.now() - began) % SPIN_MS)))
    )
    run(
      settled.finally(() => {
        refreshing = false
        render()
      }),
      () => unread && showError(unread)
    )
  }

  function showError(message: string | null): void {
    errorBar.textContent = message ?? ''
    errorBar.hidden = message === null
  }

  /** On refusal, shows the error and reloads; storage echoes wait for the last write. */
  function run(request: Promise<unknown>, then?: () => void): void {
    pending++
    request
      .then(
        () => {
          showError(null)
          then?.()
        },
        (error: unknown) => {
          showError(error instanceof Error ? error.message : 'The change could not be saved.')
          staleWhilePending = true
        }
      )
      .finally(() => {
        pending--
        if (pending === 0 && staleWhilePending) {
          staleWhilePending = false
          void loadTodos()
        }
      })
  }

  /** Optimistic: shows the change, then sends it. */
  function update(id: string, patch: Record<string, string | null | string[]>): void {
    const parsed = parsePatch(patch)
    if (typeof parsed === 'string') {
      showError(parsed)
      return
    }
    const next = updateTodo(todos, id, parsed, Date.now())
    if (next) {
      todos = next.todos
      render()
    }
    run(orca.plugin.request('todos.update', { id, ...patch }))
  }

  const BEAT_MS = 600
  const FOLD_MS = 200
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

  /** The shown row or card of a to-do. */
  function itemOf(id: string): HTMLElement | null {
    for (const el of document.querySelectorAll<HTMLElement>(`[data-drag-id="${CSS.escape(id)}"]`)) {
      if (el.offsetParent) return el
    }
    return null
  }

  function release(id: string): void {
    clearTimeout(leaveTimers.get(id))
    leaveTimers.delete(id)
    leaving.delete(id)
  }

  /** Ticking done shows the tick where the to-do is for a beat, then it leaves (`leave`); ticking again in the beat restores its status. Unticking is immediate. */
  function toggle(todo: Todo, box: HTMLElement): void {
    const focused = document.activeElement === box
    const status = leaving.get(todo.id) ?? toggledStatus(todo)
    release(todo.id)
    if (status === 'done') {
      leaving.set(todo.id, todo.status)
      leaveTimers.set(
        todo.id,
        setTimeout(() => leave(todo.id), BEAT_MS)
      )
    }
    update(todo.id, { status })
    const icon = itemOf(todo.id)?.querySelector<HTMLElement>('.status-icon')
    if (status !== 'done' && !reducedMotion.matches) {
      icon?.firstElementChild?.animate([{ transform: 'scale(0.6)', opacity: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
    }
    if (focused) icon?.focus()
  }

  /** Folds an element to nothing; `gap` is the flex gap it leaves behind. */
  function fold(el: HTMLElement, gap: number): Animation {
    const s = getComputedStyle(el)
    el.style.overflow = 'hidden'
    return el.animate(
      [
        { height: s.height, minHeight: '0px', paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, borderTopWidth: s.borderTopWidth, borderBottomWidth: s.borderBottomWidth, marginTop: '0px' },
        { height: '0px', minHeight: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', marginTop: `${-gap}px`, opacity: 0 }
      ],
      { duration: FOLD_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' }
    )
  }

  /** After the beat the row or card folds away (its group too when it was the last), so what is below slides up; then it is drawn where done to-dos go, if this view shows them. */
  function leave(id: string): void {
    leaveTimers.delete(id)
    const item = itemOf(id)
    const zone = item?.parentElement
    const hadFocus = Boolean(item?.contains(document.activeElement))
    // Focus moves on to the next status icon in the view, else the one before.
    const icons = [...document.querySelectorAll<HTMLElement>('.status-icon')].filter((b) => b.offsetParent)
    const at = icons.findIndex((b) => b.dataset.id === id)
    const nextId = at < 0 ? undefined : (icons[at + 1] ?? icons[at - 1])?.dataset.id
    const finish = (): void => {
      if (!leaving.delete(id)) return
      render()
      const back = itemOf(id)
      if (back && !reducedMotion.matches) back.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' })
      if (hadFocus && nextId) itemOf(nextId)?.querySelector<HTMLElement>('.status-icon')?.focus()
    }
    if (!item || !zone) return finish()
    if (reducedMotion.matches) {
      item.animate([{ opacity: 0 }], { duration: 120, fill: 'forwards' }).finished.then(finish, finish)
      return
    }
    const header = zone.childElementCount === 1 ? zone.previousElementSibling : null
    const folds =
      header instanceof HTMLElement && header.matches('.group')
        ? [fold(header, 0), fold(zone, 0)]
        : [fold(item, Number.parseFloat(getComputedStyle(zone).rowGap) || 0)]
    Promise.all(folds.map((a) => a.finished)).then(finish, finish)
  }

  function saveUi(next: Partial<Ui>): void {
    ui = { ...ui, ...next }
    render()
    void orca.storage.set(UI_KEY, ui)
  }

  /** The to-dos, the project records and their folder status, which change together. */
  async function loadTodos(): Promise<void> {
    const [stored, records, status] = await Promise.all([orca.storage.get(STORAGE_KEY), orca.storage.get(PROJECTS_KEY), orca.storage.get(FOLDER_STATUS_KEY)])
    todos = parseTodos(stored)
    projects = parseProjects(records)
    statuses = parseFolderStatuses(status)
    todoFile = null
    render()
  }

  async function loadColors(): Promise<void> {
    colors = parseTagColors(await orca.storage.get(TAG_COLORS_KEY))
    render()
  }

  function openSearch(open: boolean): void {
    searching = open
    if (!open) {
      query = ''
      searchInput.value = ''
    }
    render()
    if (open) searchInput.focus()
  }

  const viewKey = (entry: Entry): string => (entry.kind === 'details' ? `details:${entry.id}` : entry.kind)

  /** Shows the current view of `next`; `direction` animates the change. */
  function navigate(next: History, direction?: Direction): void {
    const from = viewKey(current(history))
    history = next
    const to = viewKey(current(next))
    const id = currentId(next)
    if (to !== from) {
      if (editing) saveEditor()
      selectedId = id
      menu = null
      running = null
      sendNote = null
      copied = null
      paletteTag = null
      editing = null
      confirmingClear = false
      repoMenu = false
      if (to !== 'connect') connectPage = null
      else if (!connectPage) connectPage = freshConnect(null)
      shownFile = null
      problemsOpen = null
      renaming = null
      projectPalette = null
      confirmingProject = null
      adding = null
      if (id) loadWorkspaces()
      if (to === 'projects' || to === 'connect') loadRepos()
    }
    // The closing drawer and scrim are hidden by `render`; copies of them slide away.
    const closing = from !== 'list' && to === 'list'
    const ghosts = mode === 'board' && direction && closing ? [detailsView, scrim].flatMap((el) => (el ? [ghost(el)] : [])) : []
    render()
    if (direction && to !== from) travel(direction, from === 'list', ghosts)
  }

  /** An inert copy of a shown element, just after it. */
  function ghost(el: HTMLElement): HTMLElement {
    const copy = el.cloneNode(true)
    if (!(copy instanceof HTMLElement)) return el
    copy.inert = true
    copy.removeAttribute('id')
    copy.setAttribute('aria-hidden', 'true')
    copy.style.animation = 'none'
    // Typed values are not part of a copy.
    const fields = el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
    copy.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea').forEach((field, i) => {
      field.value = fields[i]?.value ?? ''
    })
    el.after(copy)
    copy.scrollTop = el.scrollTop
    return copy
  }

  /** Panel, and the board's drawer between its views: the new view comes in from the side it lies on. Board: the drawer slides in, or its `ghosts` slide out. Reduced motion only fades. */
  function travel(direction: Direction, opened: boolean, ghosts: HTMLElement[]): void {
    const reduce = reducedMotion.matches
    const easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
    const shift = (px: number): string => (reduce ? 'none' : `translateX(${px}px)`)
    if (mode === 'panel' || (!opened && ghosts.length === 0)) {
      const view = detailsView.hidden ? listView : detailsView
      view?.animate([{ opacity: 0, transform: shift(direction === 'back' ? -28 : 28) }, { opacity: 1, transform: 'none' }], { duration: reduce ? 150 : 280, easing })
      return
    }
    const timing: KeyframeAnimationOptions = { duration: reduce ? 150 : 250, easing, fill: 'forwards' }
    for (const copy of ghosts) {
      const out = copy.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: copy.classList.contains('drawer') ? shift(28) : 'none' }], timing)
      out.finished.then(() => copy.remove(), () => copy.remove())
    }
    if (!opened) return
    detailsView.animate([{ opacity: 0, transform: shift(28) }, { opacity: 1, transform: 'none' }], { ...timing, fill: 'none' })
    scrim?.animate([{ opacity: 0 }, { opacity: 1 }], { ...timing, fill: 'none' })
  }

  function openDetails(id: string): void {
    navigate(push(history, { kind: 'details', id }), 'forward')
  }

  /** A back when the list is the view before. */
  function closeDetails(): void {
    navigate(previous(history)?.kind === 'list' ? back(history) : push(history, LIST), 'back')
  }

  /** `arg`: the project Connect opens for, or the Guide section to show. */
  function openPage(kind: Page, arg?: string): void {
    if (kind === 'connect') connectPage = freshConnect(arg ?? null)
    if (kind === 'guide') guideSection = arg ?? null
    navigate(push(history, { kind }), 'forward')
  }

  /** A page opened from Settings goes back there, Connect from Projects too; any other page closes. */
  function leavePage(): void {
    const before = previous(history)?.kind
    if ((page() !== 'settings' && before === 'settings') || (page() === 'connect' && before === 'projects')) go('back')
    else closeDetails()
  }

  function go(direction: Direction): void {
    navigate(direction === 'back' ? back(history) : forward(history), direction)
  }

  function saveEditor(): void {
    clearTimeout(saveTimer)
    const field = editing
    const todo = selected()
    if (!field || !todo) return
    const area = element(`#d-${field}`, detailsView).querySelector('textarea')
    if (area && area.value !== todo[field]) update(todo.id, { [field]: area.value })
  }

  function closeEditor(): void {
    saveEditor()
    editing = null
    caretLine = null
    render()
  }

  function saveTitle(area: HTMLTextAreaElement): void {
    const todo = selected()
    if (!todo) return
    const title = area.value.replace(/\s+/g, ' ').trim()
    if (!title) area.value = todo.title
    else if (title !== todo.title) update(todo.id, { title })
  }

  /** Non-links stay in the field and show in the error bar. */
  function addLinks(todo: Todo, field: HTMLInputElement): void {
    const { urls, bad } = linksFrom(field.value)
    if (bad) {
      showError(`Not a link: ${bad}. Paste a URL, or write owner/repo#123.`)
      return
    }
    field.value = ''
    const added = urls.filter((url) => !todo.links.includes(url))
    if (added.length) update(todo.id, { links: [...todo.links, ...added] })
  }

  function saveProject(field: HTMLInputElement): void {
    const todo = selected()
    if (!todo) return
    const name = field.value.replace(/\s+/g, ' ').trim()
    if (name !== (todo.project ?? '')) update(todo.id, { project: name || null })
    field.value = selected()?.project ?? ''
  }

  /** Repainting the header drops focus, so it goes back to the trigger. */
  function focusTrigger(name: string): void {
    document.querySelector<HTMLElement>(`.menu[data-menu="${CSS.escape(name)}"] > .menu-button`)?.focus()
  }

  function toggleMenu(name: string): void {
    if (menu?.name === name) {
      menu = null
    } else {
      repoMenu = false
      const { items, current } = menuOf(name)
      menu = { name, active: items.findIndex((i) => i.value === current) }
      if (name === 'link-session') loadRecent()
      if (name === 'send-session' || name === CONVERT_MENU || name === CONNECT_AGENT) loadRunning()
    }
    render()
    focusTrigger(name)
  }

  function pickMenu(name: string, value: string): void {
    menu = null
    if (name.startsWith('proj:')) return pickProject(name, value)
    if (name === CONVERT_MENU) return sendConvert(value)
    if (name === CONNECT_PROJECT || name === CONNECT_REPO || name === CONNECT_FOLDER || name === CONNECT_AGENT) return pickConnect(name, value)
    if (name === 'scope' && value === MANAGE_PROJECTS) return openPage('projects')
    if (name === 'parent') {
      const field = detailsView.querySelector<HTMLInputElement>('#d-parent-find')
      if (field) {
        field.value = ''
        field.blur()
      }
      const todo = selected()
      if (todo) setParent(todo.id, value)
      return render()
    }
    if (name === 'project') {
      const field = projectInput()
      if (field) {
        field.value = value
        saveProject(field)
        field.blur()
      }
    } else if (name === 'scope' && value !== ui.scope) {
      confirmingClear = false
      // A new focus starts unfiltered.
      priority = 'any'
      saveUi({ scope: parseScope(value) })
    } else if (name === 'priority') {
      priority = parsePriority(value)
    } else if (name === 'agent') {
      saveUi({ agent: parseUi({ agent: value }).agent })
    } else if (name === 'surface' && value !== ui.surface) {
      saveUi({ surface: parseUi({ surface: value }).surface })
    } else if (name === 'workspace' && value !== startWorkspace()) {
      startIn = value
      recent = null
    } else if (name === 'link-session') {
      const todo = selected()
      if (todo) run(orca.plugin.request('todos.linkSession', { id: todo.id, sessionId: value }))
    } else if (name === 'send-session') {
      const todo = selected()
      if (todo) send(todo, value)
    }
    render()
    if (name !== 'project') focusTrigger(name)
  }

  /** Arrows move the highlight, Enter picks, Escape closes; true when the key was used. */
  function menuKey(event: KeyboardEvent): boolean {
    const m = menu
    if (!m || event.isComposing) return false
    const { items } = menuOf(m.name)
    const last = items.length - 1
    // Home and End stay with the text in the project field.
    const inField = fieldMenu(m.name)
    let active = m.active
    if (event.key === 'ArrowDown') active = active >= last ? 0 : active + 1
    else if (event.key === 'ArrowUp') active = active <= 0 ? last : active - 1
    else if (event.key === 'Home' && !inField) active = 0
    else if (event.key === 'End' && !inField) active = last
    else if (event.key === 'Enter' && items[active]) {
      event.preventDefault()
      pickMenu(m.name, items[active].value)
      return true
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      menu = null
      render()
      if (!inField) focusTrigger(m.name)
      return true
    } else return false
    event.preventDefault()
    menu = { name: m.name, active }
    render()
    document.querySelector('.menu-list:not(.is-closing) .menu-item.is-active')?.scrollIntoView({ block: 'nearest' })
    return true
  }

  // Pressing an item must not take focus from the field or the trigger.
  document.addEventListener('mousedown', (event) => {
    if (event.target instanceof Element && event.target.closest('.menu-list')) event.preventDefault()
  })
  // Focus leaving a header menu closes it.
  document.addEventListener('focusin', (event) => {
    if (!menu || fieldMenu(menu.name)) return
    if (event.target instanceof Element && event.target.closest('.menu')) return
    menu = null
    render()
  })

  document.addEventListener('click', (event) => {
    // A click outside an open header menu closes it.
    const inMenu = event.target instanceof Element && event.target.closest('.menu, .menu-list')
    if (menu && !fieldMenu(menu.name) && !inMenu) {
      menu = null
      render()
    }
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null
    if (!target) return
    const todo = findTodo(target.dataset.id)
    const current = selected()
    const value = target.dataset.value
    switch (target.dataset.action) {
      case 'toggle':
        if (todo) toggle(todo, target)
        break
      case 'parent-detach':
        if (current) setParent(current.id, null)
        break
      case 'promote-item': {
        const field = target.dataset.field
        const index = Number(target.dataset.index)
        if (!current || !isTextField(field) || !Number.isInteger(index)) break
        const { markdown, text } = removeChecklistItem(current[field], index)
        if (!text.trim()) break
        update(current.id, { [field]: markdown })
        run(orca.plugin.request('todos.add', { text, parent: current.id }))
        break
      }
      case 'set-theme':
        saveUi({ appearance: value === 'light' ? 'light' : 'auto' })
        break
      case 'set-subs':
        saveUi({ subs: value === 'parent' ? 'parent' : 'status' })
        break
      case 'cycle':
        if (todo) update(todo.id, { priority: cyclePriority(todo.priority) })
        break
      case 'open':
        if (todo) openDetails(todo.id)
        break
      case 'close':
        closeDetails()
        break
      case 'set-status':
        if (current && isStatus(value)) update(current.id, { status: value })
        break
      case 'set-priority':
        if (current) update(current.id, { priority: value === 'high' || value === 'med' || value === 'low' ? value : null })
        break
      case 'edit-field': {
        const field = target.dataset.field
        // Selecting text is not a click to edit.
        if (!current || !isTextField(field) || editing === field || window.getSelection()?.toString()) break
        if (editing) closeEditor()
        const line = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-line]')?.dataset.line : undefined
        editing = field
        caretLine = line === undefined ? null : Number(line)
        render()
        break
      }
      case 'check-item': {
        const field = target.dataset.field
        const index = Number(target.dataset.index)
        if (current && isTextField(field) && Number.isInteger(index)) {
          update(current.id, { [field]: toggleChecklistItem(current[field], index) })
        }
        break
      }
      case 'link':
        event.preventDefault()
        if (target.dataset.href) void orca.shell?.openExternal(target.dataset.href)
        break
      case 'tag-palette':
        paletteTag = paletteTag === target.dataset.tag ? null : (target.dataset.tag ?? null)
        render()
        break
      case 'tag-color': {
        const tag = target.dataset.tag
        paletteTag = null
        if (tag && isTagColor(value)) {
          colors = { ...colors, [tag]: value }
          run(orca.plugin.request('tags.setColor', { tag, color: value }))
        }
        render()
        break
      }
      case 'tag-remove': {
        const tag = target.dataset.tag
        if (paletteTag === tag) paletteTag = null
        if (current && tag) update(current.id, { tags: current.tags.filter((t) => t !== tag) })
        break
      }
      case 'link-remove': {
        const href = target.dataset.href
        if (current && href) update(current.id, { links: current.links.filter((l) => l !== href) })
        break
      }
      case 'delete':
        if (todo) {
          todos = todos.filter((t) => t.id !== todo.id)
          render()
          run(orca.plugin.request('todos.remove', { id: todo.id }))
        }
        break
      case 'filter':
        saveUi({ filter: parseUi({ filter: value }).filter })
        break
      case 'clear':
        confirmingClear = true
        render()
        break
      case 'clear-cancel':
        confirmingClear = false
        render()
        break
      case 'clear-confirm': {
        // Only the ones in view.
        const ids = scoped().filter((t) => t.status === 'done').map((t) => t.id)
        confirmingClear = false
        todos = todos.filter((t) => !ids.includes(t.id))
        render()
        run(orca.plugin.request('todos.clearDone', { ids }))
        break
      }
      case 'search':
        openSearch(!searching)
        break
      case 'clear-priority':
        priority = 'any'
        render()
        break
      case 'menu':
        if (value) toggleMenu(value)
        break
      case 'menu-pick':
        if (target.dataset.menu && value !== undefined) pickMenu(target.dataset.menu, value)
        break
      case 'session-open': {
        const key = target.dataset.key
        if (todo && key) run(orca.plugin.request('sessions.open', { id: todo.id, key }))
        break
      }
      case 'session-unlink': {
        const key = target.dataset.key
        if (!todo || !key) break
        const next = unlinkSession(todos, todo.id, key, Date.now())
        if (next) {
          todos = next.todos
          render()
        }
        run(orca.plugin.request('todos.unlinkSession', { id: todo.id, key }))
        break
      }
      case 'session-start': {
        const workspaceId = startWorkspace()
        if (!todo || !workspaceId || startingId) break
        startingId = todo.id
        render()
        const started = orca.plugin.request('todos.start', { id: todo.id, workspaceId, agent: ui.agent, surface: ui.surface })
        run(
          started.finally(() => {
            startingId = null
            render()
          })
        )
        break
      }
      case 'layout': {
        const next: Layout = value === 'board' ? 'board' : 'list'
        saveUi(mode === 'panel' ? { layout: next } : { tabLayout: next })
        break
      }
      case 'expand':
        run(orca.plugin.request('board.open'))
        break
      case 'theme':
        saveUi({ appearance: ui.appearance === 'light' ? 'auto' : 'light' })
        break
      case 'refresh':
        refresh()
        break
      case 'guide':
        openPage('guide')
        break
      case 'settings':
        openPage('settings')
        break
      case 'open-projects':
        openPage('projects')
        break
      case 'connect':
        openPage('connect', target.dataset.tag)
        break
      case 'guide-files':
        openPage('guide', 'files')
        break
      case 'connect-go':
        connectGo()
        break
      case 'connect-done':
        closeDetails()
        break
      case 'file-open':
        if (todo) run(orca.plugin.request('todos.openFile', { id: todo.id }))
        break
      case 'page-back':
        go('back')
        break
      case 'set-notes':
        setSetting(NOTES_SETTING, !notesEnabled)
        break
      case 'project-reconnect':
        openPage('connect', target.dataset.tag)
        break
      case 'project-problems': {
        const key = target.dataset.tag?.toLowerCase() ?? null
        problemsOpen = problemsOpen === key ? null : key
        render()
        break
      }
      case 'project-import':
        if (target.dataset.tag && target.dataset.value) importTodoTxt(target.dataset.tag, target.dataset.value)
        break
      case 'copy-convert':
        copyConvert()
        break
      case 'project-new':
        adding = randomProjectColor()
        render()
        detailsView.querySelector<HTMLInputElement>('#p-new')?.focus()
        break
      case 'project-color': {
        const name = target.dataset.tag
        projectPalette = null
        if (name && isTagColor(value)) changeProject(name, { color: value })
        else render()
        if (name) focusTrigger(projectMenu(name))
        break
      }
      case 'project-delete':
        if (target.dataset.tag) deleteProject(target.dataset.tag)
        break
      case 'project-delete-cancel':
        confirmingProject = null
        render()
        break
      case 'copy-ref':
        if (current?.ref) void copyText(current.ref).then((ok) => flashCopied('ref', ok))
        break
      case 'copy-brief':
        void copyText(AGENT_BRIEF).then((ok) => flashCopied('brief', ok))
        break
      case 'copy-handoff':
        if (current) {
          void fileFor(current)
            .then((file) => copyText(handoffText(current, file, todos)))
            .then((ok) => flashCopied('handoff', ok))
        }
        break
    }
  })

  addInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') addInput.value = ''
    if (event.key !== 'Enter' || event.isComposing) return
    const text = addInput.value
    if (!text.trim()) return
    addInput.value = ''
    // A focused project applies unless the text has its own `+project`.
    const project = ui.scope.startsWith('project:') ? ui.scope.slice('project:'.length) : null
    // The Backlog tab adds to the backlog.
    const status = layoutNow() === 'list' && ui.filter === 'backlog' ? 'backlog' : 'ready'
    run(orca.plugin.request('todos.add', { text, project, status }))
  })

  searchInput.addEventListener('input', () => {
    query = searchInput.value
    render()
  })
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') openSearch(false)
  })

  detailsView.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.id === 'd-project') saveProject(event.target)
  })
  detailsView.addEventListener('focusin', (event) => {
    if (event.target instanceof HTMLInputElement && (event.target.id === 'd-project' || event.target.id === 'd-parent-find')) {
      menu = { name: event.target.id === 'd-project' ? 'project' : 'parent', active: -1 }
      render()
    }
  })

  detailsView.addEventListener('keydown', (event) => {
    const field = event.target
    if (field instanceof HTMLInputElement && (field.id === 'c-new' || field.id === 'c-folder')) {
      if (event.isComposing) return
      if (event.key === 'Enter') {
        event.preventDefault()
        if (field.id === 'c-new') commitConnectProject(field)
        else commitConnectFolder(field)
      } else if (event.key === 'Escape' && connectPage) {
        event.preventDefault()
        event.stopPropagation()
        connectPage = { ...connectPage, naming: false, otherField: false }
        render()
        focusTrigger(field.id === 'c-new' ? CONNECT_PROJECT : CONNECT_FOLDER)
      }
      return
    }
    if (field instanceof HTMLInputElement && (field.id === 'p-rename' || field.id === 'p-new')) {
      if (event.isComposing) return
      if (event.key === 'Enter') {
        event.preventDefault()
        if (field.id === 'p-rename') commitRename(field, true)
        else commitNew(field)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        const name = field.dataset.tag
        renaming = null
        adding = null
        render()
        if (name) focusTrigger(projectMenu(name))
        else detailsView.querySelector<HTMLElement>('.proj-add')?.focus()
      }
      return
    }
    const todo = selected()
    if (!todo) return
    if (field instanceof HTMLInputElement && field.id === 'd-parent-find') {
      if (menu?.name === 'parent' && menuKey(event)) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        menu = { name: 'parent', active: 0 }
        render()
      } else if (event.key === 'Escape') {
        field.value = ''
        field.blur()
      }
      return
    }
    if (field instanceof HTMLInputElement && field.id === 'd-sub-add') {
      if (event.key === 'Escape') {
        field.value = ''
        field.blur()
      } else if (event.key === 'Enter' && !event.isComposing && field.value.trim()) {
        run(orca.plugin.request('todos.add', { text: field.value, parent: todo.id }))
        field.value = ''
      }
      return
    }
    if (field instanceof HTMLInputElement && field.id === 'd-project') {
      if (menu?.name === 'project' && menuKey(event)) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        menu = { name: 'project', active: 0 }
        render()
      } else if (event.key === 'Enter' && !event.isComposing) {
        // The change event saves what was typed.
        menu = null
        render()
      } else if (event.key === 'Escape') {
        field.value = todo.project ?? ''
        field.blur()
      }
      return
    }
    if (field instanceof HTMLTextAreaElement && field.id === 'd-title') {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault()
        field.blur()
      }
      if (event.key === 'Escape') {
        event.stopPropagation()
        field.value = todo.title
        field.blur()
      }
      return
    }
    if (field instanceof HTMLTextAreaElement) {
      if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
        event.preventDefault()
        event.stopPropagation()
        closeEditor()
      } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        const before = field.value.slice(0, field.selectionStart)
        const line = before.slice(before.lastIndexOf('\n') + 1)
        const next = continueList(line)
        if (next === null) return
        event.preventDefault()
        if (next === '') {
          field.setRangeText('', field.selectionStart - line.length, field.selectionStart, 'end')
        } else {
          field.setRangeText(`\n${next}`, field.selectionStart, field.selectionEnd, 'end')
        }
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
      return
    }
    if (!(field instanceof HTMLInputElement) || (field.id !== 'd-tag-add' && field.id !== 'd-link-add')) return
    if (event.key === 'Escape') {
      field.value = ''
      field.blur()
    }
    if (event.key !== 'Enter' || event.isComposing) return
    if (field.id === 'd-link-add') {
      addLinks(todo, field)
      return
    }
    const added = parseTagInput(field.value).filter((t) => !todo.tags.includes(t))
    field.value = ''
    if (added.length) update(todo.id, { tags: [...todo.tags, ...added] })
  })
  // Pasting links into the empty field adds them at once.
  detailsView.addEventListener('paste', (event) => {
    const field = event.target
    const todo = selected()
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (!todo || !(field instanceof HTMLInputElement) || field.id !== 'd-link-add' || field.value.trim()) return
    const { urls, bad } = linksFrom(text)
    if (bad || urls.length === 0) return
    event.preventDefault()
    field.value = text
    addLinks(todo, field)
  })
  detailsView.addEventListener('input', (event) => {
    const field = event.target
    if (field instanceof HTMLInputElement && (field.id === 'd-project' || field.id === 'd-parent-find')) {
      menu = { name: field.id === 'd-project' ? 'project' : 'parent', active: -1 }
      render()
      return
    }
    if (!(field instanceof HTMLTextAreaElement)) return
    autosize(field)
    if (field.classList.contains('md-editor')) {
      clearTimeout(saveTimer)
      saveTimer = setTimeout(saveEditor, 600)
    }
  })
  detailsView.addEventListener('focusout', (event) => {
    const field = event.target
    // Leaving the app keeps a rename or a new name open.
    if (field instanceof HTMLInputElement && (field.id === 'c-new' || field.id === 'c-folder')) {
      if (!document.hasFocus() || !connectPage) return
      connectPage = { ...connectPage, naming: false, otherField: false }
      render()
      return
    }
    if (field instanceof HTMLInputElement && (field.id === 'p-rename' || field.id === 'p-new')) {
      if (!document.hasFocus()) return
      if (field.id === 'p-rename' && renaming) commitRename(field, false)
      else if (field.id === 'p-new' && adding && !field.value.trim()) {
        adding = null
        render()
      }
      return
    }
    if (field instanceof HTMLInputElement && (field.id === 'd-project' || field.id === 'd-parent-find') && (menu?.name === 'project' || menu?.name === 'parent')) {
      menu = null
      render()
      return
    }
    if (!(field instanceof HTMLTextAreaElement)) return
    if (field.id === 'd-title') {
      saveTitle(field)
      return
    }
    if (!editing) return
    // Leaving the app keeps the editor open.
    if (document.hasFocus()) closeEditor()
    else saveEditor()
  })

  // Back and forward per pane: the to-dos, and in the panel the notes below them (see panes.ts).
  type Nav = { canGo: (direction: Direction) => boolean; go: (direction: Direction) => void }
  const todosNav: Nav = { canGo: (direction) => (direction === 'back' ? canBack(history) : canForward(history)), go }
  const navFor = (pane: Pane): Nav => (pane === 'notes' && notes ? notes : todosNav)
  /** The pane an element is in; null for the page itself. */
  const paneOf = (target: EventTarget | null): Pane | null =>
    !(target instanceof Element) || target === document.body || target === document.documentElement ? null : notes?.pane.contains(target) ? 'notes' : 'todos'
  let lastPane: Pane = 'todos'
  for (const type of ['pointerdown', 'focusin'] as const) {
    document.addEventListener(type, (event) => (lastPane = paneOf(event.target) ?? lastPane), true)
  }

  document.addEventListener('keydown', (event) => {
    if (menu && !fieldMenu(menu.name) && menuKey(event)) return
    const typing = isTyping(event.target)
    if (event.key === '/' && !typing && (mode === 'board' || !selectedId)) {
      event.preventDefault()
      openSearch(true)
    }
    // Esc: an open note goes back when the notes have focus; else open to-do details close.
    const keyPane = navPane('key', { pointer: null, focus: paneOf(document.activeElement), last: lastPane })
    if (event.key === 'Escape' && !typing && !(keyPane === 'notes' && notes?.close())) {
      if (projectPalette || confirmingProject) {
        projectPalette = null
        confirmingProject = null
        render()
      } else if (page()) leavePage()
      else if (selectedId) closeDetails()
    }
    if (event.key === 'Enter' && !typing && event.target instanceof HTMLElement && event.target.matches('.card')) {
      const id = event.target.dataset.id
      if (id) openDetails(id)
    }
    // Cmd+[ and Cmd+] (Ctrl elsewhere), as in the browser.
    const command = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
    if (!command || event.altKey || event.shiftKey || typing) return
    const direction = event.key === '[' || event.code === 'BracketLeft' ? 'back' : event.key === ']' || event.code === 'BracketRight' ? 'forward' : null
    if (!direction) return
    event.preventDefault()
    navFor(keyPane).go(direction)
  })

  // Mouse back and forward buttons.
  document.addEventListener('mouseup', (event) => {
    if (event.button !== 3 && event.button !== 4) return
    event.preventDefault()
    const pane = navPane('button', { pointer: paneOf(event.target), focus: paneOf(document.activeElement), last: lastPane })
    navFor(pane).go(event.button === 3 ? 'back' : 'forward')
  })

  // Two-finger horizontal swipes: the hint follows the fingers, and the gesture is decided once they lift (see swipe.ts).
  const swipeHint = document.createElement('div')
  swipeHint.className = 'swipe'
  swipeHint.setAttribute('aria-hidden', 'true')
  swipeHint.innerHTML = '<span class="swipe-dot"><svg viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg></span>'
  document.body.append(swipeHint)
  let swipe = startSwipe()
  /** The pane a swipe drives, fixed when it starts. */
  let swipeNav: Nav = todosNav
  let swipeTimer: ReturnType<typeof setTimeout> | undefined
  let snapTimer: ReturnType<typeof setTimeout> | undefined

  function hideSwipeHint(): void {
    clearTimeout(snapTimer)
    swipeHint.classList.remove('is-tracking', 'is-armed', 'is-snap')
    swipeHint.style.setProperty('--p', '0')
  }

  /** The fingers lifted: an armed swipe goes, anything else eases out. */
  function endSwipe(): void {
    const direction = swipeArmed(swipe)
    if (!direction || !swipeNav.canGo(direction)) return hideSwipeHint()
    swipeHint.classList.remove('is-tracking', 'is-armed')
    swipeHint.classList.add('is-snap')
    snapTimer = setTimeout(hideSwipeHint, 180)
    swipeNav.go(direction)
  }

  document.addEventListener(
    'wheel',
    (event) => {
      clearTimeout(swipeTimer)
      // Fingers at rest send nothing, so a pause this long ends the gesture; a lift with momentum ends it sooner.
      swipeTimer = setTimeout(() => {
        if (swipe.phase === 'track') endSwipe()
        swipe = startSwipe()
      }, SWIPE_IDLE_MS)
      if (swipe.phase === 'ignore' || swipe.phase === 'lifted') return
      if (event.ctrlKey || isTyping(document.activeElement)) {
        if (swipe.phase === 'track') hideSwipeHint()
        swipe = { ...swipe, phase: 'ignore' }
        return
      }
      // A new gesture drives the pane under the pointer; its hint sits at that pane's middle.
      if (swipe.phase === 'open' && swipe.x === 0 && swipe.y === 0) {
        const pane = navPane('swipe', { pointer: paneOf(event.target), focus: paneOf(document.activeElement), last: lastPane })
        swipeNav = navFor(pane)
        const box = (pane === 'notes' ? notes?.pane : document.getElementById('top'))?.getBoundingClientRect()
        swipeHint.style.top = box ? `${box.top + box.height / 2}px` : ''
      }
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? innerWidth : 1
      swipe = swipeWheel(swipe, event.deltaX * unit, event.deltaY * unit, (sign) => scrollsAlong(event.target, sign))
      if (swipe.phase === 'lifted') return endSwipe()
      if (swipe.phase !== 'track') return
      const direction = swipeDirection(swipe)
      const able = swipeNav.canGo(direction)
      clearTimeout(snapTimer)
      swipeHint.classList.remove('is-snap')
      swipeHint.dataset.side = direction
      swipeHint.classList.add('is-tracking')
      swipeHint.classList.toggle('is-off', !able)
      swipeHint.classList.toggle('is-armed', able && swipeArmed(swipe) !== null)
      swipeHint.style.setProperty('--p', String(swipeProgress(swipe)))
    },
    { passive: true }
  )

  // Drag and drop.
  let dragId: string | null = null

  /** Hovering a to-do's body this long while dragging makes the drop nest under it. */
  const NEST_MS = 300
  let nestHover: string | null = null
  let nestId: string | null = null
  let nestTimer: ReturnType<typeof setTimeout> | undefined

  function clearDropMarks(): void {
    for (const el of document.querySelectorAll('.drop-before, .drop-end')) el.classList.remove('drop-before', 'drop-end')
  }

  function clearNest(): void {
    clearTimeout(nestTimer)
    nestHover = null
    nestId = null
    for (const el of document.querySelectorAll('.is-nest-target')) el.classList.remove('is-nest-target')
  }

  /** Optimistic like `update`; the worker checks the rules. */
  function setParent(id: string, parent: string | null): void {
    todos = todos.map((t) => (t.id === id ? { ...t, parentId: parent, updatedAt: Date.now() } : t))
    render()
    run(orca.plugin.request('todos.update', { id, parent }))
  }

  /** The item a drop at `y` lands before; null for the end. */
  function dropTarget(zone: HTMLElement, y: number): HTMLElement | null {
    for (const item of zone.querySelectorAll<HTMLElement>('[data-drag-id]')) {
      if (item.dataset.dragId === dragId) continue
      const box = item.getBoundingClientRect()
      if (y < box.top + box.height / 2) return item
    }
    return null
  }

  const zoneOf = (event: Event): HTMLElement | null =>
    event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drop-status]') : null

  document.addEventListener('dragstart', (event) => {
    const item = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drag-id]') : null
    if (!item || !event.dataTransfer) return
    dragId = item.dataset.dragId ?? null
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', dragId ?? '')
    item.classList.add('is-dragging')
  })
  document.addEventListener('dragover', (event) => {
    // The middle half of another to-do, held for a beat, nests; its edges reorder as before.
    const over = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drag-id]') : null
    const box = over?.getBoundingClientRect()
    const overId = over?.dataset.dragId ?? null
    const body =
      dragId && overId && box && Math.abs(event.clientY - (box.top + box.height / 2)) < box.height / 4 && canNest(todos, dragId, overId) ? overId : null
    if (body !== nestHover) {
      clearNest()
      nestHover = body
      if (body && over) {
        nestTimer = setTimeout(() => {
          nestId = body
          clearDropMarks()
          over.classList.add('is-nest-target')
        }, NEST_MS)
      }
    }
    if (nestId && dragId) {
      event.preventDefault()
      return
    }
    const zone = zoneOf(event)
    if (!zone || !dragId) return
    event.preventDefault()
    clearDropMarks()
    const before = dropTarget(zone, event.clientY)
    if (before) before.classList.add('drop-before')
    else zone.classList.add('drop-end')
  })
  document.addEventListener('drop', (event) => {
    if (nestId && dragId) {
      event.preventDefault()
      const child = dragId
      const parent = nestId
      clearNest()
      setParent(child, parent)
      return
    }
    const zone = zoneOf(event)
    const id = dragId
    const status: Status | undefined = isStatus(zone?.dataset.dropStatus) ? zone?.dataset.dropStatus : undefined
    if (!zone || !id || !status) return
    event.preventDefault()
    release(id)
    const beforeId = dropTarget(zone, event.clientY)?.dataset.dragId ?? null
    clearDropMarks()
    const moved = moveTodo(todos, id, status, beforeId, Date.now())
    if (moved) {
      todos = moved.todos
      render()
    }
    run(orca.plugin.request('todos.move', { id, status, beforeId }))
  })
  document.addEventListener('dragend', () => {
    dragId = null
    clearNest()
    clearDropMarks()
    for (const el of document.querySelectorAll('.is-dragging')) el.classList.remove('is-dragging')
  })

  // External changes wait for our in-flight writes (see `run`), so nothing flips back.
  orca.storage.onDidChange(({ key }) => {
    if (key === STORAGE_KEY || key === PROJECTS_KEY || key === FOLDER_STATUS_KEY) {
      if (pending > 0) staleWhilePending = true
      else void loadTodos()
    }
    if (key === TAG_COLORS_KEY) void loadColors()
  })
  orca.settings.onDidChange(({ key }) => {
    if (key === NOTES_SETTING) void readSettings()
  })

  async function start(): Promise<void> {
    ui = parseUi(await orca.storage.get(UI_KEY))
    colors = parseTagColors(await orca.storage.get(TAG_COLORS_KEY))
    notesEnabled = (await orca.settings.get(NOTES_SETTING)) !== false
    await loadTodos()
    // A fresh install opens the Guide once; the worker decides and keeps the flag.
    if (mode === 'panel' && fieldsOf(await orca.plugin.request('guide.firstRun').catch(() => null)).show === true) openPage('guide')
  }

  start().catch((error: unknown) => showError(error instanceof Error ? error.message : 'Could not load the to-dos.'))
}
