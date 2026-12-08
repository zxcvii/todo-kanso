// The list's only writer: panels, the board and AI agents all go through these requests.
import type { HostParams, HostResult } from 'orca/host'
import type { HostCallError, OrcaWorkerApi } from 'orca/worker'
import {
  addTodo,
  agentPrompt,
  applyAgentEvent,
  childrenOf,
  asPaste,
  handoffText,
  isStatus,
  isTagColor,
  linkSession,
  matchesScope,
  moveTodo,
  parentOf,
  parentProblem,
  parseQuickAdd,
  parsePatch,
  parseTagColors,
  parseTodos,
  scopesOf,
  sessionKey,
  statusBarText,
  STATUSES,
  STORAGE_KEY,
  TAG_COLORS,
  TAG_COLORS_KEY,
  unlinkSession,
  updateTodo,
  visibleTodos,
  type AgentState,
  type Filter,
  type PriorityFilter,
  type Scope,
  type Session,
  type TagColor,
  type Todo
} from './model'
import { makeNote, NOTE_MAX, NOTES_KEY, parseNotes, updateNote, type Note } from './notes'
import { findByRef, parseRefState, REFS_KEY, renamePrefix, retirePrefix, withRefs, type RefState } from './refs'
import {
  checkProjectName,
  cleanFolder,
  findProject,
  folderOwner,
  isConnected,
  parseProjects,
  projectInfos,
  projectRepos,
  PROJECTS_KEY,
  randomProjectColor,
  removeProject,
  renameTodos,
  repoOwner,
  syncProjects,
  type Project,
  type ProjectInfo
} from './projects'
import { readdir } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { ensureFile, isMainCheckout, listMarkdown, readText, removeFile, scanTree, writeAtomic } from './filesync'
import { rankFolders } from './folders'
import { convertBrief, setupBrief } from './convert'
import {
  dropSynced,
  FILES_KEY,
  FOLDER_STATUS_KEY,
  ignoreList,
  isSkippedFile,
  KANSO_IGNORE,
  mergeFiles,
  MIGRATED_KEY,
  migrateToFolders,
  parseFolderStatuses,
  parseSynced,
  parseTodoFile,
  pathOf,
  planWrites,
  renameSynced,
  resolveFolders,
  serializeTodo,
  shouldWrite,
  TODO_DIR,
  todoPath,
  type Checkout,
  type FolderStatus,
  type FolderStatuses,
  type Folders,
  type RefreshSummary,
  type Synced
} from './todofile'
import { kebabName, parseTodoTxt } from './todotxt'

export const STATUS_ITEM = 'open-count'
const PASTE_CHUNK = 4000
/** Storage key of each imported todo.txt's content hash, by absolute path. */
const IMPORTED_KEY = 'folders.imported'

/** FNV-1a of `text`. */
function textHash(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0
  return hash.toString(16).padStart(8, '0')
}

const FILTERS: readonly string[] = ['active', 'backlog', 'done', 'all'] satisfies Filter[]
const PRIORITY_FILTERS: readonly string[] = ['any', 'high', 'med', 'low', 'none'] satisfies PriorityFilter[]

const invalid = (message: string): Error => Object.assign(new Error(message), { code: 'invalid_params' })

const fields = (input: unknown): Record<string, unknown> =>
  typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {}

function idOf(input: unknown): string {
  const id = fields(input).id
  if (typeof id !== 'string' || !id) throw invalid('id must be a to-do id from todos.list')
  return id
}

function textOf(input: unknown, name: string, hint: string): string {
  const value = fields(input)[name]
  if (typeof value !== 'string' || !value.trim()) throw invalid(`${name} must be ${hint}`)
  return value.trim()
}

/** The string, trimmed; undefined when it was not given at all; `invalid_params` when it is not a string. */
function optionalText(input: unknown, name: string): string | undefined {
  const value = fields(input)[name]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || !value.trim()) throw invalid(`${name} must be a non-empty string`)
  return value.trim()
}

/** Rejects with the host's code and a message that says what failed and why. */
function hostFailed(what: string, error: unknown): Error {
  const code = (error as Partial<HostCallError>)?.code ?? 'action_failed'
  const reason = error instanceof Error ? error.message : String(error)
  const hint =
    code === 'capability_denied' || code === 'consent_required'
      ? ' Allow Todo Kanso its workspace and agent permissions in Orca, then try again.'
      : ''
  return Object.assign(new Error(`Could not ${what}: ${reason}.${hint}`), { code })
}

const host = <T>(what: string, call: Promise<T>): Promise<T> =>
  call.catch((error: unknown) => {
    throw hostFailed(what, error)
  })

/** The focused workspace's row, matched by name and branch when its ids differ. */
const focusedIn = <W extends { id: string; name: string; branch: string | null }>(
  list: readonly W[],
  context: HostResult<'workspace.readContext'>
): W | undefined =>
  list.find((w) => w.id === context?.workspaceId) ?? list.find((w) => w.name === context?.displayName && w.branch === context?.branch)

/** The large view's tab: an empty file the board editor opens by name (the manifest's `filenames`), the same path in every workspace. */
export const BOARD_FILE = '.kanso/To-dos'
/** Keeps that file, and itself, out of git; written once and never overwritten. */
const BOARD_IGNORE = '.kanso/.gitignore'
const BOARD_IGNORE_TEXT = '# Todo Kanso: the large view opens To-dos as a tab; it stays empty and out of git.\nTo-dos\n.gitignore\n'

const FILES_DEBOUNCE_MS = 300

/** Storage key of the flag set once the panel has asked whether to show the Guide. */
export const GUIDE_SEEN_KEY = 'guide.seen'

const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** Orca's own CLI answers for what a plugin's host API cannot reach: chat (Chat UI) agents, which have no terminal. */
const CLI_TIMEOUT_MS = 20000
/** `null` once no candidate worked; `undefined` until one is tried. */
let cliFile: string | null | undefined

/** The plugin's environment may name a paired server; the to-dos belong to this Orca. */
const cliEnv = (): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = { ...process.env }
  for (const name of ['ORCA_ENVIRONMENT', 'ORCA_PAIRING_CODE', 'ORCA_REMOTE_PAIRING']) delete env[name]
  return env
}

/** `ORCA_TODO_KANSO_CLI=off` turns the bridge off; a path there names a CLI to run instead. */
const cliOff = (): boolean => {
  const value = process.env.ORCA_TODO_KANSO_CLI ?? ''
  return value !== '' && /^(?:0|false|no|off)$/i.test(value)
}
const cliConfigured = (): string | undefined => {
  const value = process.env.ORCA_TODO_KANSO_CLI ?? ''
  return value === '' || /^(?:0|false|no|off)$/i.test(value) ? undefined : value
}

function cliCandidates(): string[] {
  const bin = process.platform === 'win32' ? 'orca.cmd' : 'orca'
  const binDir = process.env.ORCA_CLI_BIN_DIR?.replace(/[\\/]+$/, '')
  const app = process.execPath.replace(/[\\/](MacOS|Helpers)[\\/][^\\/]+$/, '')
  const found = [cliConfigured() ?? '', binDir ? `${binDir}/${bin}` : '', `${app}/Resources/bin/${bin}`, bin]
  return [...new Set(found.filter(Boolean))]
}

const missingBinary = (error: unknown): boolean =>
  (error as { code?: string } | null)?.code === 'ENOENT' || /not found|ENOENT/i.test(message(error))

type CliReply = { ok?: boolean; result?: unknown; error?: { code?: string; message?: string } }

/** Runs `orca … --json` and resolves the reply; rejects when no Orca CLI can be run. */
function cli(args: readonly string[]): Promise<CliReply> {
  const run = (file: string): Promise<CliReply> =>
    new Promise((resolve, reject) => {
      execFile(file, [...args, '--json'], { timeout: CLI_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: cliEnv() }, (error, stdout) => {
        // The CLI prints its JSON reply (also for a refusal) and exits 0; a spawn failure prints nothing.
        if (!stdout) return reject(error ?? new Error('no output'))
        try {
          resolve(JSON.parse(stdout) as CliReply)
        } catch {
          reject(error ?? new Error('the Orca CLI printed no JSON'))
        }
      })
    })
  const attempt = (files: readonly string[], index: number): Promise<CliReply> => {
    if (index >= files.length) {
      cliFile = null
      return Promise.reject(new Error('the Orca CLI was not found'))
    }
    return run(files[index]).then(
      (reply) => {
        cliFile = files[index]
        return reply
      },
      (error: unknown) => (missingBinary(error) ? attempt(files, index + 1) : Promise.reject(error))
    )
  }
  if (cliOff()) return Promise.reject(new Error('the Orca CLI bridge is turned off (ORCA_TODO_KANSO_CLI)'))
  if (cliConfigured() !== undefined) return run(cliConfigured() as string)
  if (cliFile === null) return Promise.reject(new Error('the Orca CLI was not found'))
  if (cliFile !== undefined) return run(cliFile)
  return attempt(cliCandidates(), 0)
}

/** The `result` of a CLI reply, or a refusal as an error with the host's code. */
async function cliResult(args: readonly string[], what: string): Promise<unknown> {
  const reply = await cli(args).catch((error: unknown) => {
    throw Object.assign(new Error(`Could not ${what}: ${message(error)}`), { code: 'unavailable' })
  })
  if (reply.ok === false) {
    const code = reply.error?.code === 'agent_unknown' ? 'invalid_params' : 'action_failed'
    throw Object.assign(new Error(reply.error?.message ?? `Could not ${what}`), { code })
  }
  return reply.result
}

let stopFiles: (() => Promise<void>) | undefined

/** Writes pending files before the worker stops. */
export async function deactivate(): Promise<void> {
  await stopFiles?.()
}

export default function activate(orca: OrcaWorkerApi): void {
  let queue: Promise<unknown> = Promise.resolve()
  const load = async (): Promise<Todo[]> => parseTodos(await orca.storage.get(STORAGE_KEY))
  const loadProjects = async (): Promise<Project[]> => parseProjects(await orca.storage.get(PROJECTS_KEY))
  const loadRefs = async (): Promise<RefState> => parseRefState(await orca.storage.get(REFS_KEY))

  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn)
    queue = run.catch(() => undefined)
    return run
  }

  /** Stores the list with every to-do's ref and a record for each project it names, then queues its files; `projects` replaces the records. */
  const save = async (todos: Todo[], projects?: Project[]): Promise<Todo[]> => {
    const synced = syncProjects(todos, projects ?? (await loadProjects()))
    if (projects || synced.added) await orca.storage.set(PROJECTS_KEY, synced.projects)
    const refs = withRefs(synced.todos, await loadRefs())
    await orca.storage.set(STORAGE_KEY, refs.todos)
    if (refs.changed) await orca.storage.set(REFS_KEY, refs.state)
    scheduleFiles()
    return refs.todos
  }

  /** Runs `fn` on the stored list, queued behind other writes, and stores the result; a to-do result comes back with its ref. */
  const change = <T>(fn: (todos: Todo[]) => { todos: Todo[]; result: T }): Promise<T> =>
    serial(async () => {
      const { todos, result } = fn(await load())
      const saved = await save(todos)
      const id = typeof result === 'object' && result !== null && 'ref' in result && 'id' in result ? result.id : undefined
      return (saved.find((t) => t.id === id) ?? result) as T
    })

  orca.panels.handle('todos.list', async (input) => {
    const repos = projectRepos(await loadProjects())
    const { filter, priority, query, project, repo } = fields(input)
    const scope: Scope =
      typeof project === 'string' && project ? `project:${project}` : typeof repo === 'string' && repo ? `repo:${repo}` : 'all'
    return visibleTodos(
      (await load()).filter((t) => matchesScope(t, scope, repos)),
      typeof filter === 'string' && FILTERS.includes(filter) ? (filter as Filter) : 'all',
      typeof query === 'string' ? query : '',
      typeof priority === 'string' && PRIORITY_FILTERS.includes(priority) ? (priority as PriorityFilter) : 'any'
    )
  })

  // Every project, even one without to-dos; a project's linked repo counts among the repos.
  orca.panels.handle('todos.projects', async () => scopesOf(await load(), await loadProjects()))

  /** The project `name` in `input` names, or a refusal. */
  const projectIn = (projects: readonly Project[], input: unknown): Project => {
    const { name } = fields(input)
    if (typeof name !== 'string' || !name.trim()) throw invalid('name must be a project name from projects.list')
    const project = findProject(projects, name)
    if (!project) throw invalid(`no project named ${name.trim()}; see projects.list`)
    return project
  }
  const colorIn = (input: unknown): TagColor | undefined => {
    const { color } = fields(input)
    if (color === undefined) return undefined
    if (!isTagColor(color)) throw invalid(`color must be one of ${TAG_COLORS.join(', ')}`)
    return color
  }
  /** Undefined when absent; null unlinks. */
  const repoIn = (input: unknown, projects: readonly Project[], project?: Project): string | null | undefined => {
    const { repo } = fields(input)
    if (repo === undefined || repo === null) return repo
    if (typeof repo !== 'string' || !repo.trim()) throw invalid('repo must be a repository (`project`) from workspaces.list, or null')
    const owner = repoOwner(projects, repo.trim(), project)
    if (owner) throw invalid(`${repo.trim()} is already linked to ${owner.name}`)
    return repo.trim()
  }

  /** Each project with its open and total to-dos and, when connected, its folder's last status. */
  const infos = async (projects: readonly Project[], todos: readonly Todo[]): Promise<ProjectInfo[]> => {
    const status = await loadStatus()
    return projectInfos(projects, todos).map((p) => ({ ...p, sync: isConnected(p) ? (status[p.name.toLowerCase()] ?? null) : null }))
  }

  // By name, with open and total to-dos, folder and sync status.
  orca.panels.handle('projects.list', () => serial(async () => infos(await loadProjects(), await load())))

  orca.panels.handle('projects.add', (input) =>
    serial(async () => {
      const projects = await loadProjects()
      const checked = checkProjectName(projects, fields(input).name)
      if (typeof checked === 'string') throw invalid(checked)
      const project: Project = {
        name: checked.name,
        color: colorIn(input) ?? randomProjectColor(),
        repo: repoIn(input, projects) ?? null,
        folder: null,
        createdAt: Date.now()
      }
      await orca.storage.set(PROJECTS_KEY, [...projects, project])
      return { ...project, open: 0, total: 0, sync: null }
    })
  )

  /** The repo named like `name`, when one is open in Orca: a renamed project keeps the folder it was guessed. */
  const repoNamed = async (name: string): Promise<string | null> => {
    const list = await orca.host.call('workspace.list').catch(() => null)
    return list?.workspaces.find((w) => w.project?.toLowerCase() === name.toLowerCase())?.project ?? null
  }

  /** The repo a folder request means: `repo` in `input`, else the project's linked repo, else the repo named like it. */
  const repoFor = async (input: unknown, project: Project): Promise<string> => {
    const { repo } = fields(input)
    if (repo !== undefined && repo !== null && (typeof repo !== 'string' || !repo.trim())) {
      throw invalid('repo must be a repository (`project`) from workspaces.list')
    }
    const name = (typeof repo === 'string' ? repo.trim() : null) ?? project.repo ?? (await repoNamed(project.name))
    if (!name) throw invalid(`Link ${project.name} to a repository first`)
    return name
  }

  /** Where `project` lands as `folder` in `repo`: that repo's local checkout and the absolute folder, or a refusal. */
  const placeIn = (project: Project, repo: string, folder: string, list: readonly Checkout[]): { root: string; dir: string } => {
    const place = resolveFolders([{ ...project, repo, folder }], list).get(project.name.toLowerCase())
    if (!place) throw invalid(`${repo} is not open on this computer in Orca`)
    return place
  }

  /** The `.md` names in the folder `project` would connect, null when it does not exist yet; refuses a taken repo or folder. */
  const checkTarget = async (projects: readonly Project[], project: Project, repo: string, folder: string, list: readonly Checkout[]): Promise<string[] | null> => {
    const owner = repoOwner(projects, repo, project)
    if (owner) throw invalid(`${repo} is already linked to ${owner.name}`)
    const other = folderOwner(projects, repo, folder, project)
    if (other) throw invalid(`${repo}/${folder} is already connected to ${other.name}`)
    const { dir } = placeIn(project, repo, folder, list)
    return listFolder(dir).catch((error: unknown) => {
      if ((error as { code?: string } | null)?.code === 'ENOTDIR') throw invalid(`${folder} is a file, not a folder`)
      throw error
    })
  }

  const folderIn = (input: unknown): string => {
    const { folder } = fields(input)
    const cleaned = cleanFolder(folder === undefined ? TODO_DIR : folder)
    if (typeof cleaned !== 'string') throw invalid(cleaned.error)
    return cleaned
  }

  // A rename moves its to-dos and keeps their refs and the prefix; `repo: null` unlinks (and disconnects); a new repo reconnects the same folder there.
  orca.panels.handle('projects.update', (input) => {
    const { rename } = fields(input)
    if (rename !== undefined && typeof rename !== 'string') throw invalid('rename must be the new name')
    if ('folder' in fields(input)) throw invalid('use projects.connect to change the folder')
    return serial(async () => {
      const projects = await loadProjects()
      const project = projectIn(projects, input)
      const color = colorIn(input)
      const repo = repoIn(input, projects, project)
      const checked = rename === undefined ? { name: project.name } : checkProjectName(projects, rename, project)
      if (typeof checked === 'string') throw invalid(checked.replace(/^name/, 'rename'))
      const renamed = checked.name !== project.name
      const moved = checked.name.toLowerCase() !== project.name.toLowerCase()
      const relink = isConnected(project) && repo !== undefined && repo?.toLowerCase() !== project.repo.toLowerCase()
      const list = relink && repo ? await checkouts() : []
      if (relink && repo && project.folder) await checkTarget(projects, project, repo, project.folder, list)
      const guessed = moved && repo === undefined && !project.repo && !repoOwner(projects, project.name, project) ? await repoNamed(project.name) : null
      const updated: Project = {
        ...project,
        name: checked.name,
        color: color ?? project.color,
        repo: repo === undefined ? (project.repo ?? guessed) : repo,
        folder: repo === null ? null : project.folder
      }
      const next = projects.map((p) => (p === project ? updated : p))
      if (relink) {
        await flush()
        await forget(project.name.toLowerCase())
      }
      if (moved) await renameRecords(project.name.toLowerCase(), checked.name.toLowerCase())
      if (!renamed) await orca.storage.set(PROJECTS_KEY, next)
      else {
        if (moved) await orca.storage.set(REFS_KEY, renamePrefix(await loadRefs(), project.name, checked.name))
        await save(renameTodos(await load(), project.name, checked.name), next)
      }
      if (relink && repo) await readFolders(resolveFolders(next, list), checked.name.toLowerCase())
      return (await infos([updated], await load()))[0]
    })
  })

  // Its to-dos move to No project and keep their refs; its prefix is not given again; its folder's files stay.
  orca.panels.handle('projects.remove', (input) =>
    serial(async () => {
      const projects = await loadProjects()
      const project = projectIn(projects, input)
      await flush()
      await forget(project.name.toLowerCase())
      const removed = removeProject(await load(), projects, project)
      await orca.storage.set(REFS_KEY, retirePrefix(await loadRefs(), project.name))
      await save(removed.todos, removed.projects)
      return { removed: 1, moved: removed.moved }
    })
  )

  // The repo's folders that look like to-dos, best first; `repo` overrides the project's.
  orca.panels.handle('projects.folders', async (input) => {
    const project = projectIn(await loadProjects(), input)
    const repo = await repoFor(input, project)
    const { root } = placeIn(project, repo, project.folder ?? TODO_DIR, await checkouts())
    const { dirs, truncated } = await scanTree(root)
    const current = project.repo?.toLowerCase() === repo.toLowerCase() ? project.folder : null
    return { repo, root, suggestions: rankFolders(dirs, current), truncated }
  })

  // Syncs the project with `folder` (default .kanso/todos) in its repo: reads it, then writes its to-dos there; the same folder again reads it.
  const connect = (input: unknown) =>
    serial(async () => {
      await migrate()
      const projects = await loadProjects()
      const project = projectIn(projects, input)
      const folder = folderIn(input)
      const repo = await repoFor(input, project)
      const list = await checkouts()
      const names = await checkTarget(projects, project, repo, folder, list)
      await flush()
      const key = project.name.toLowerCase()
      const sameRepo = project.repo?.toLowerCase() === repo.toLowerCase()
      // A new folder starts without records; so does a folder that is gone, which connecting creates again.
      if (!sameRepo || project.folder !== folder || names === null) await forget(key)
      const updated: Project = { ...project, repo: sameRepo ? project.repo : repo, folder }
      const next = projects.map((p) => (p === project ? updated : p))
      await orca.storage.set(PROJECTS_KEY, next)
      const { summary, written } = await readFolders(resolveFolders(next, list), key)
      return { project: (await infos([updated], await load()))[0], read: summary, written }
    })
  orca.panels.handle('projects.connect', connect)

  // Stops syncing: the project, its to-dos and the folder's files all stay.
  orca.panels.handle('projects.disconnect', (input) =>
    serial(async () => {
      const projects = await loadProjects()
      const project = projectIn(projects, input)
      if (!isConnected(project)) throw invalid(`${project.name} is not connected to a folder`)
      await flush()
      await forget(project.name.toLowerCase())
      const updated: Project = { ...project, folder: null }
      await orca.storage.set(PROJECTS_KEY, projects.map((p) => (p === project ? updated : p)))
      return (await infos([updated], await load()))[0]
    })
  )

  /** The to-do an id or address (any case) names. */
  const byIdOrRef = (todos: readonly Todo[], key: string): Todo | undefined =>
    todos.find((t) => t.id === key) ?? findByRef(todos, key)

  /** The parent `key` names for `childId`, or invalid_params saying why it cannot be. */
  const parentFor = (todos: readonly Todo[], childId: string, key: string): Todo => {
    const parent = byIdOrRef(todos, key)
    if (!parent) throw invalid(`parent: no to-do with id or address ${key}`)
    const problem = parentProblem(todos, childId, parent.id)
    if (problem) throw invalid(`parent: ${problem}`)
    return parent
  }

  orca.panels.handle('todos.add', (input) => {
    const { text, project, status, parent } = fields(input)
    if (typeof text !== 'string') throw invalid('text must be a string, such as "Fix login #auth !high +nova"')
    if (project !== undefined && project !== null && typeof project !== 'string') throw invalid('project must be a name or null')
    if (status !== undefined && !isStatus(status)) throw invalid(`status must be one of ${STATUSES.join(', ')}`)
    if (parent !== undefined && parent !== null && (typeof parent !== 'string' || !parent.trim())) {
      throw invalid('parent must be a to-do id or address, such as "WEB-12"')
    }
    return change((todos) => {
      const id = newId()
      const key = (typeof parent === 'string' ? parent.trim() : null) ?? parseQuickAdd(text).parent
      const parentTodo = key ? parentFor(todos, id, key) : null
      const todo = addTodo(todos, text, Date.now(), id, typeof project === 'string' ? project.trim() || null : null, status, parentTodo)
      if (!todo) throw invalid('text needs a title besides #tags, !priority, +project, ^parent and links')
      return { todos: [...todos, todo], result: todo }
    })
  })

  orca.panels.handle('todos.update', (input) => {
    const id = idOf(input)
    const patch = parsePatch(input)
    if (typeof patch === 'string') throw invalid(patch)
    const fieldsIn = fields(input)
    const parent = fieldsIn.parent
    if ('parent' in fieldsIn && parent !== null && (typeof parent !== 'string' || !parent.trim())) {
      throw invalid('parent must be a to-do id or address, such as "WEB-12", or null')
    }
    return change((todos) => {
      const now = Date.now()
      const updated = updateTodo(todos, id, patch, now)
      if (!updated) throw invalid(`no to-do with id ${id}`)
      if (!('parent' in fieldsIn)) return { todos: updated.todos, result: updated.todo }
      const parentId = typeof parent === 'string' ? parentFor(todos, id, parent.trim()).id : null
      if (parentId === updated.todo.parentId) return { todos: updated.todos, result: updated.todo }
      const todo: Todo = { ...updated.todo, parentId, updatedAt: now }
      return { todos: updated.todos.map((t) => (t.id === id ? todo : t)), result: todo }
    })
  })

  orca.panels.handle('todos.move', (input) => {
    const id = idOf(input)
    const { status, beforeId } = fields(input)
    if (status !== undefined && !isStatus(status)) throw invalid(`status must be one of ${STATUSES.join(', ')}`)
    if (beforeId !== undefined && beforeId !== null && typeof beforeId !== 'string') {
      throw invalid('beforeId must be a to-do id, or null for the end')
    }
    return change((todos) => {
      const current = todos.find((t) => t.id === id)
      if (!current) throw invalid(`no to-do with id ${id}`)
      const moved = moveTodo(todos, id, status ?? current.status, beforeId ?? null, Date.now())
      if (!moved) throw invalid(`no to-do with id ${id}`)
      return { todos: moved.todos, result: moved.todo }
    })
  })

  orca.panels.handle('todos.remove', (input) => {
    const id = idOf(input)
    return change((todos) => {
      if (!todos.some((t) => t.id === id)) throw invalid(`no to-do with id ${id}`)
      const kept = todos.filter((t) => t.id !== id).map((t) => (t.parentId === id ? { ...t, parentId: null } : t))
      return { todos: kept, result: { removed: 1 } }
    })
  })

  // Without `ids`, clears every done to-do.
  orca.panels.handle('todos.clearDone', (input) => {
    const { ids } = fields(input)
    if (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string'))) {
      throw invalid('ids must be a list of to-do ids')
    }
    const only = ids ? new Set<unknown>(ids) : null
    return change((todos) => {
      const kept = todos.filter((t) => t.status !== 'done' || (only !== null && !only.has(t.id)))
      return { todos: kept, result: { removed: todos.length - kept.length } }
    })
  })

  const workspaces = async (): Promise<{ id: string; name: string; branch: string | null; project: string | null }[]> => {
    const { workspaces } = await host('list workspaces', orca.host.call('workspace.list'))
    // A worktree's own name is its branch; its project names it apart from the project's other worktrees.
    return workspaces.map((w) => ({ id: w.id, name: w.project ?? w.name, branch: w.branch, project: w.project ?? null }))
  }

  const todoOf = async (id: string): Promise<Todo> => {
    const todo = (await load()).find((t) => t.id === id)
    if (!todo) throw invalid(`no to-do with id ${id}`)
    return todo
  }

  /** Links `session` to `id` through the write queue; a to-do removed meanwhile is refused. */
  const link = (id: string, session: Omit<Session, 'at'>): Promise<Todo> =>
    change((todos) => {
      const linked = linkSession(todos, id, session, Date.now())
      if (!linked) throw invalid(`no to-do with id ${id}`)
      return { todos: linked.todos, result: linked.todo }
    })


  type Chat = {
    chatId: string
    agent: string | null
    title: string | null
    state: AgentState
    workspaceId: string
    workspace: string
    branch: string | null
    updatedAt: number
  }
  const CHATS_MS = 4000
  /** `key`: the CLI setting the list was read under, so changing it never serves a stale list. */
  let chats: { at: number; key: string; list: Chat[] } | null = null
  let chatsDown: { until: number; key: string } | null = null

  /**
   * Orca's chat agents, which have no terminal and so are missing from `agents.list`: `orca agent list`
   * names each one with the id `agent send` takes. A missing CLI leaves them out, never fails the caller.
   */
  const chatAgents = async (): Promise<Chat[]> => {
    const key = process.env.ORCA_TODO_KANSO_CLI ?? ''
    if (chatsDown && chatsDown.key === key && Date.now() < chatsDown.until) return []
    if (chats && chats.key === key && Date.now() - chats.at < CHATS_MS) return chats.list
    const result = (await cliResult(['agent', 'list'], 'list the agents').catch((error: unknown) => {
      chatsDown = { until: Date.now() + 60_000, key }
      orca.log(`Chat agents are left out: ${message(error)}`)
      return null
    })) as { agents?: unknown } | null
    const rows = result && Array.isArray(result.agents) ? result.agents : []
    const known = await workspaces().catch(() => [])
    const list = rows.flatMap((row): Chat[] => {
      const r = fields(row)
      if (r.kind !== 'chat' || typeof r.orcaSessionId !== 'string' || !r.orcaSessionId) return []
      const workspaceId = typeof r.worktreeId === 'string' ? r.worktreeId : ''
      if (!workspaceId) return []
      const w = known.find((k) => k.id === workspaceId)
      const state: AgentState = r.state === 'working' || r.state === 'blocked' || r.state === 'waiting' ? r.state : 'done'
      return [
        {
          chatId: r.orcaSessionId,
          agent: typeof r.agent === 'string' && r.agent ? r.agent : null,
          title: typeof r.title === 'string' ? r.title : null,
          state,
          workspaceId,
          workspace: w?.name ?? (typeof r.workspace === 'string' && r.workspace ? r.workspace : workspaceId),
          branch: w?.branch ?? null,
          updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : Date.now()
        }
      ]
    })
    chats = { at: Date.now(), key, list }
    return list
  }

  /** Posts `text` into a chat as a person's message would, and returns once the chat has taken it. */
  const sendToChat = async (chat: Chat, text: string): Promise<void> => {
    await cliResult(['agent', 'send', chat.chatId, text], `send the to-do to the ${chat.agent ?? 'agent'} chat`)
    chats = null
  }

  // `focused` is the focused workspace's `workspace.list` id.
  orca.panels.handle('workspaces.list', async () => {
    const [list, context] = await Promise.all([
      workspaces(),
      orca.host.call('workspace.readContext').catch(() => null)
    ])
    return { workspaces: list, focused: focusedIn(list, context)?.id ?? null }
  })

  // The large view: the board editor in a tab of the focused workspace, on an empty `.kanso/To-dos` kept out of git.
  orca.panels.handle('board.open', async () => {
    const [{ workspaces: rows }, context] = await Promise.all([
      host('list workspaces', orca.host.call('workspace.list')),
      orca.host.call('workspace.readContext').catch(() => null)
    ])
    const w = focusedIn(rows.map((r) => ({ ...r, name: r.project ?? r.name })), context)
    if (!w) throw invalid('Open a workspace first: the large view opens as one of its tabs')
    if (w.hostId !== null && w.hostId !== 'local') throw invalid('The large view needs a workspace on this computer')
    const root = w.path.replace(/[\\/]+$/, '')
    await ensureFile(`${root}/${BOARD_IGNORE}`, BOARD_IGNORE_TEXT)
    await ensureFile(`${root}/${BOARD_FILE}`, '')
    return host('open the large view', orca.host.call('editor.open', { workspaceId: w.id, path: BOARD_FILE }))
  })

  orca.panels.handle('sessions.recent', async (input) => {
    const { workspaceId } = fields(input)
    if (workspaceId !== undefined && (typeof workspaceId !== 'string' || !workspaceId)) {
      throw invalid('workspaceId must be a workspace id from workspaces.list')
    }
    const [{ sessions }, chatsHere] = await Promise.all([
      host('list past agent sessions', orca.host.call('agent.listSessions', { ...(workspaceId ? { workspaceId } : {}), limit: 20 })),
      chatAgents()
    ])
    const past = sessions.map((s) => ({
      sessionId: s.sessionId,
      agent: s.agent,
      title: s.title,
      workspaceId: s.workspaceId,
      branch: s.branch,
      updatedAt: s.updatedAt,
      running: s.running,
      chat: false
    }))
    // Chats are not in Agent Session History: their id is Orca's own, and `chat` says which list they came from.
    const chatsPast = chatsHere
      .filter((c) => !workspaceId || c.workspaceId === workspaceId)
      .map((c) => ({
        sessionId: c.chatId,
        agent: c.agent ?? '',
        title: c.title ?? '',
        workspaceId: c.workspaceId,
        branch: c.branch,
        updatedAt: c.updatedAt,
        running: c.state === 'working',
        chat: true
      }))
    return [...past, ...chatsPast].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20)
  })

  /**
   * Starts `agent` as an Orca Chat UI chat through the CLI: the host API launches terminals only.
   * A launch Orca cannot make a chat falls back to a terminal, which is linked instead.
   */
  const startChat = async (
    id: string,
    todo: Todo,
    workspaceId: string,
    row: HostResult<'workspace.list'>['workspaces'][number],
    agent: string,
    workspace: { name: string; branch: string | null }
  ): Promise<Todo> => {
    if (row.hostId !== null && row.hostId !== 'local') {
      throw invalid('Starting a chat needs a workspace on this computer; choose CLI to start a terminal agent')
    }
    const launched = fields(
      await cliResult(
        ['agent', 'launch', '--agent', agent, '--worktree', `path:${row.path}`, '--surface', 'chat', '--prompt', agentPrompt(todo)],
        `start ${agent} as a chat in ${workspace.name}`
      )
    )
    const outcome = fields(launched.outcome)
    const handle = typeof outcome.handle === 'string' ? outcome.handle : ''
    if (outcome.kind === 'structured') {
      const chatId = typeof outcome.sessionId === 'string' && outcome.sessionId ? outcome.sessionId : handle
      if (!chatId) throw Object.assign(new Error('Orca did not say which chat started; open it and link the session instead'), { code: 'action_failed' })
      chats = null
      return link(id, { workspaceId, workspace: workspace.name, branch: workspace.branch, agent, terminalId: null, chatId, sessionId: null, state: 'working' })
    }
    if (!handle) throw Object.assign(new Error('Orca did not say where the agent started; open it and link the session instead'), { code: 'action_failed' })
    return link(id, { workspaceId, workspace: workspace.name, branch: workspace.branch, agent, terminalId: handle, chatId: null, sessionId: null, state: 'working' })
  }

  orca.panels.handle('todos.start', async (input) => {
    const id = idOf(input)
    const workspaceId = textOf(input, 'workspaceId', 'a workspace id from workspaces.list')
    const agent = textOf(input, 'agent', 'an agent name, such as "claude" or "codex"')
    const surface = optionalText(input, 'surface') ?? 'cli'
    if (surface !== 'cli' && surface !== 'chat') throw invalid('surface must be "cli" or "chat"')
    const todo = await todoOf(id)
    const rows = (await host('list workspaces', orca.host.call('workspace.list'))).workspaces
    const row = rows.find((w) => w.id === workspaceId)
    if (!row) throw invalid(`no workspace with id ${workspaceId}; pick one from workspaces.list`)
    // A worktree's own name is its branch; its project names it apart from the project's other worktrees.
    const workspace = { name: row.project ?? row.name, branch: row.branch }
    if (surface === 'chat') return startChat(id, todo, workspaceId, row, agent, workspace)
    const { terminalId } = await host(
      `start ${agent} in ${workspace.name}`,
      orca.host.call('agent.launch', { workspaceId, agent, prompt: agentPrompt(todo) })
    )
    return link(id, { workspaceId, workspace: workspace.name, branch: workspace.branch, agent, terminalId, chatId: null, sessionId: null, state: 'working' })
  })

  // For an agent already running in Orca: it passes its ORCA_WORKSPACE_ID and ORCA_TERMINAL_HANDLE.
  orca.panels.handle('todos.claim', async (input) => {
    const id = idOf(input)
    const workspaceId = textOf(input, 'workspace', 'the ORCA_WORKSPACE_ID of the agent’s terminal')
    const terminalId = textOf(input, 'terminal', 'the ORCA_TERMINAL_HANDLE of the agent’s terminal')
    const { agent } = fields(input)
    if (agent !== undefined && agent !== null && typeof agent !== 'string') throw invalid('agent must be an agent name, such as "claude"')
    await todoOf(id)
    const list = await workspaces()
    type Running = { terminalId: string | null; agent: string | null; state: Session['state']; sessionId?: string | null }
    const agentsIn = (workspaceId: string): Promise<Running[]> =>
      orca.host.call('agents.list', { workspaceId }).then(
        (r) => r.agents,
        () => []
      )
    let workspace = list.find((w) => w.id === workspaceId)
    let running = workspace ? (await agentsIn(workspace.id)).find((a) => a.terminalId === terminalId) : undefined
    if (!workspace) {
      // The env id may not be a `workspace.list` id: find the workspace whose agents include this terminal.
      const found = await Promise.all(list.map(async (w) => ({ w, a: (await agentsIn(w.id)).find((a) => a.terminalId === terminalId) })))
      const hit = found.find((f) => f.a)
      workspace = hit?.w
      running = hit?.a
    }
    return link(id, {
      workspaceId: workspace?.id ?? workspaceId,
      workspace: workspace?.name ?? workspaceId,
      branch: workspace?.branch ?? null,
      agent: (typeof agent === 'string' && agent.trim()) || running?.agent || null,
      terminalId,
      chatId: null,
      sessionId: running?.sessionId ?? null,
      state: running?.state ?? 'working'
    })
  })

  orca.panels.handle('todos.linkSession', async (input) => {
    const id = idOf(input)
    const sessionId = textOf(input, 'sessionId', 'a session id from sessions.recent')
    await todoOf(id)
    // A chat's id is Orca's own, and it has no agent session to resume: link it as the chat it is.
    const chat = (await chatAgents()).find((c) => c.chatId === sessionId)
    if (chat) {
      return link(id, {
        workspaceId: chat.workspaceId,
        workspace: chat.workspace,
        branch: chat.branch,
        agent: chat.agent,
        terminalId: null,
        chatId: chat.chatId,
        sessionId: null,
        state: null
      })
    }
    const { sessions } = await host('list past agent sessions', orca.host.call('agent.listSessions', { limit: 200 }))
    const past = sessions.find((s) => s.sessionId === sessionId)
    if (!past) throw invalid(`no past session with id ${sessionId}; pick one from sessions.recent`)
    if (!past.workspaceId) throw invalid(`session ${sessionId} has no Orca workspace to resume it in`)
    const workspace = (await workspaces()).find((w) => w.id === past.workspaceId)
    return link(id, {
      workspaceId: past.workspaceId,
      workspace: workspace?.name ?? past.branch ?? past.workspaceId,
      branch: workspace?.branch ?? past.branch,
      agent: past.agent,
      terminalId: null,
      chatId: null,
      sessionId,
      state: null
    })
  })

  orca.panels.handle('todos.unlinkSession', (input) => {
    const id = idOf(input)
    const key = textOf(input, 'key', 'a session key from the to-do’s sessions')
    return change((todos) => {
      if (!todos.some((t) => t.id === id)) throw invalid(`no to-do with id ${id}`)
      const unlinked = unlinkSession(todos, id, key, Date.now())
      if (!unlinked) throw invalid(`to-do ${id} has no session ${key}`)
      return { todos: unlinked.todos, result: unlinked.todo }
    })
  })

  // Focuses the session's terminal, else resumes it by session id, else shows its workspace.
  orca.panels.handle('sessions.open', async (input) => {
    const id = idOf(input)
    const key = textOf(input, 'key', 'a session key from the to-do’s sessions')
    const session = (await todoOf(id)).sessions.find((s) => sessionKey(s) === key)
    if (!session) throw invalid(`to-do ${id} has no session ${key}`)
    if (session.terminalId) {
      const focus = await orca.host.call('terminal.focus', { terminalId: session.terminalId }).catch(() => ({ focused: false }))
      if (focus.focused) return { how: 'focused' }
    }
    if (session.sessionId && session.agent) {
      const resumed = await host(
        `resume the ${session.agent} session`,
        orca.host.call('agent.resume', {
          workspaceId: session.workspaceId,
          agent: session.agent as HostParams<'agent.resume'>['agent'],
          sessionId: session.sessionId
        })
      )
      await change((todos) => {
        const linked = linkSession(todos, id, { ...session, terminalId: resumed.terminalId }, Date.now())
        return linked ? { todos: linked.todos, result: null } : { todos, result: null }
      })
      await orca.host.call('terminal.focus', { terminalId: resumed.terminalId }).catch(() => undefined)
      return { how: 'resumed' }
    }
    await host(`open ${session.workspace}`, orca.host.call('workspace.open', { workspaceId: session.workspaceId }))
    return { how: 'workspace' }
  })

  orca.events.on('agent.status.changed', (event) =>
    serial(async () => {
      const next = applyAgentEvent(
        await load(),
        {
          terminalId: event.terminalId,
          sessionId: event.sessionId,
          state: event.mainAgent?.state ?? event.state,
          outcome: event.mainAgent?.outcome
        },
        Date.now()
      )
      if (next) await save(next)
    }).catch((error: unknown) => orca.log(`Could not record an agent status: ${error instanceof Error ? error.message : 'failed'}`))
  )

  orca.panels.handle('tags.colors', async () => parseTagColors(await orca.storage.get(TAG_COLORS_KEY)))

  orca.panels.handle('tags.setColor', (input) => {
    const { tag, color } = fields(input)
    const name = typeof tag === 'string' ? tag.replace(/^#+/, '').trim().toLowerCase() : ''
    if (!name) throw invalid('tag must be a tag name, such as "auth"')
    if (!isTagColor(color)) throw invalid(`color must be one of ${TAG_COLORS.join(', ')}`)
    return serial(async () => {
      const colors = { ...parseTagColors(await orca.storage.get(TAG_COLORS_KEY)), [name]: color }
      await orca.storage.set(TAG_COLORS_KEY, colors)
      return { tag: name, color }
    })
  })

  // Connected folders: each connected project's to-dos as .md files in a folder of its repo, synced both ways.
  const loadSynced = async (): Promise<Synced> => parseSynced(await orca.storage.get(FILES_KEY))
  const loadStatus = async (): Promise<FolderStatuses> => parseFolderStatuses(await orca.storage.get(FOLDER_STATUS_KEY))

  const loadImported = async (): Promise<Record<string, string>> => {
    const value = await orca.storage.get(IMPORTED_KEY)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string'))
      : {}
  }

  /** The `.md` names in `dir` its `.kansoignore` does not list, or null when it does not exist. */
  const listFolder = async (dir: string): Promise<string[] | null> => {
    const names = await listMarkdown(dir)
    if (names === null) return null
    const ignored = ignoreList(await readText(`${dir}/${KANSO_IGNORE}`))
    return names.filter((name) => !ignored(name))
  }

  /** todo.txt (any case) in the folder and at the repo root, with a done.txt beside it, as absolute paths. */
  const todoTxtFiles = async (folder: { root: string; dir: string }): Promise<string[]> => {
    const found: string[] = []
    for (const dir of new Set([folder.dir, folder.root.replace(/[\\/]+$/, '')])) {
      const names = await readdir(dir).catch(() => [])
      const todo = names.find((n) => n.toLowerCase() === 'todo.txt')
      if (!todo) continue
      found.push(`${dir}/${todo}`)
      const done = names.find((n) => n.toLowerCase() === 'done.txt')
      if (done) found.push(`${dir}/${done}`)
    }
    return found
  }

  /** The folder's todo.txt files whose content changed since they were imported, repo-relative, with their task count. */
  const importsOf = async (folder: { root: string; dir: string }, imported: Record<string, string>): Promise<{ file: string; tasks: number }[]> => {
    const root = folder.root.replace(/[\\/]+$/, '')
    const list: { file: string; tasks: number }[] = []
    for (const path of await todoTxtFiles(folder)) {
      const text = await readText(path)
      if (text === null || imported[path] === textHash(text)) continue
      const tasks = parseTodoTxt(text).length
      if (tasks) list.push({ file: path.slice(root.length + 1), tasks })
    }
    return list
  }

  /** Whether `path` is a file directly in `dir`. */
  const inDir = (path: string, dir: string): boolean => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes('/')
  const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

  /** Local checkouts of the repos open in Orca; a repo's main checkout is marked. */
  const checkouts = async (): Promise<Checkout[]> => {
    const { workspaces } = await host('list workspaces', orca.host.call('workspace.list'))
    const local = workspaces.filter((w) => w.project && (w.hostId === null || w.hostId === 'local'))
    return Promise.all(local.map(async (w) => ({ project: w.project!, path: w.path, branch: w.branch, primary: await isMainCheckout(w.path) })))
  }

  let migrated = false
  /** Once: users of the old `storage.mode` files setting, or with files written, get each mapped project connected to .kanso/todos. */
  const migrate = async (): Promise<void> => {
    if (migrated) return
    if ((await orca.storage.get(MIGRATED_KEY)) !== true) {
      const synced = await loadSynced()
      if ((await orca.settings.get('storage.mode')) === 'files' || Object.keys(synced).length > 0) {
        await orca.storage.set(PROJECTS_KEY, migrateToFolders(await loadProjects(), synced, await checkouts()))
        scheduleFiles()
      }
      await orca.storage.set(MIGRATED_KEY, true)
    }
    migrated = true
  }

  /** Drops a project's file records and folder status; its files stay. */
  const forget = async (key: string): Promise<void> => {
    await orca.storage.set(FILES_KEY, dropSynced(await loadSynced(), key))
    const status = await loadStatus()
    if (!(key in status)) return
    delete status[key]
    await orca.storage.set(FOLDER_STATUS_KEY, status)
  }

  /** A renamed project keeps its file records and folder status. */
  const renameRecords = async (from: string, to: string): Promise<void> => {
    await orca.storage.set(FILES_KEY, renameSynced(await loadSynced(), from, to))
    const status = await loadStatus()
    if (!(from in status)) return
    status[to] = status[from]
    delete status[from]
    await orca.storage.set(FOLDER_STATUS_KEY, status)
  }

  type Problems = FolderStatus['problems']

  /**
   * Writes changed files and deletes stale ones, then each connected folder's status. A file changed outside and newer
   * waits for Refresh; a file that does not parse is never overwritten. `read`: problems a read just found, by lower-case
   * project (else the last ones stay); `only`: one project. Returns the files written.
   */
  const writeFiles = async (
    todos: readonly Todo[],
    synced: Synced,
    map: Folders,
    read: ReadonlyMap<string, Problems> = new Map(),
    only?: string
  ): Promise<number> => {
    const live = new Set<string>()
    const taken = new Set<string>()
    const gone = new Set<string>()
    for (const [key, folder] of map) {
      if (only !== undefined && key !== only) continue
      try {
        const names = await listFolder(folder.dir)
        // A folder that held synced files and is gone pauses writes; a new one is created on its first write.
        if (names === null && Object.entries(synced).some(([path, rec]) => rec.project === key && inDir(path, folder.dir))) gone.add(key)
        else live.add(key)
        for (const name of names ?? []) taken.add(`${folder.dir}/${name}`)
      } catch (error) {
        orca.log(`Could not list ${folder.dir}: ${message(error)}`)
      }
    }
    const plan = planWrites(todos, new Map([...map].filter(([key]) => live.has(key))), synced, taken)
    const next = { ...synced }
    const refused = new Map<string, Problems>()
    let written = 0
    for (const w of plan.write) {
      try {
        const existing = await readText(w.path)
        if (!shouldWrite(existing, w.todo, synced[w.path])) {
          const parsed = existing === null ? null : parseTodoFile(existing, baseName(w.path))
          if (typeof parsed === 'string') refused.set(w.record.project, [...(refused.get(w.record.project) ?? []), { file: baseName(w.path), error: parsed }])
          continue
        }
        await writeAtomic(w.path, w.text)
        next[w.path] = w.record
        written++
      } catch (error) {
        orca.log(`Could not write ${w.path}: ${message(error)}`)
      }
    }
    for (const path of plan.remove) {
      try {
        await removeFile(path)
        delete next[path]
      } catch (error) {
        orca.log(`Could not delete ${path}: ${message(error)}`)
      }
    }
    await orca.storage.set(FILES_KEY, next)

    const before = await loadStatus()
    const imported = await loadImported()
    const status: FolderStatuses = {}
    const at = Date.now()
    for (const p of await loadProjects()) {
      if (!isConnected(p)) continue
      const key = p.name.toLowerCase()
      const prev = before[key]
      if (only !== undefined && key !== only) {
        if (prev) status[key] = prev
        continue
      }
      const folder = map.get(key)
      const problems = [...(read.get(key) ?? prev?.problems ?? [])]
      for (const r of refused.get(key) ?? []) if (!problems.some((q) => q.file === r.file)) problems.push(r)
      const imports = folder ? await importsOf(folder, imported).catch(() => []) : []
      status[key] = {
        state: !folder ? 'no-repo' : gone.has(key) ? 'no-folder' : 'ok',
        files: folder ? Object.entries(next).filter(([path, rec]) => rec.project === key && inDir(path, folder.dir)).length : (prev?.files ?? 0),
        problems,
        ...(imports.length ? { imports } : {}),
        at
      }
    }
    await orca.storage.set(FOLDER_STATUS_KEY, status)
    return written
  }

  /** Reads the connected folders in `map` (or `only` one) into the list, the files winning where they changed, then writes back; `created`: files Kanso just wrote. */
  const readFolders = async (map: Folders, only?: string, created?: ReadonlySet<string>): Promise<{ summary: RefreshSummary; written: number }> => {
    const files: { path: string; project: string; text: string }[] = []
    const dirs: string[] = []
    const errors: RefreshSummary['errors'] = []
    for (const [key, folder] of map) {
      if (only !== undefined && key !== only) continue
      try {
        const names = await listFolder(folder.dir)
        // A missing folder is skipped, never read as every file deleted.
        if (names === null) continue
        for (const name of names) {
          if (isSkippedFile(name)) continue
          const path = `${folder.dir}/${name}`
          const text = await readText(path)
          if (text !== null) files.push({ path, project: folder.name, text })
        }
        dirs.push(folder.dir)
      } catch (error) {
        errors.push({ file: folder.dir, error: message(error) })
      }
    }
    const merged = mergeFiles(await load(), files, dirs, await loadSynced(), Date.now(), newId, created)
    const problems = new Map<string, Problems>()
    for (const [key, folder] of map) {
      if (!dirs.includes(folder.dir)) continue
      problems.set(
        key,
        merged.summary.errors.filter((e) => inDir(e.file, folder.dir)).map((e) => ({ file: baseName(e.file), error: e.error }))
      )
    }
    const written = await writeFiles(await save(merged.todos), merged.synced, map, problems, only)
    return { summary: { ...merged.summary, errors: [...errors, ...merged.summary.errors] }, written }
  }

  /** One write pass over every connected folder; runs inside `serial`. */
  const writePass = async (): Promise<void> => {
    await migrate()
    const projects = await loadProjects()
    if (!projects.some(isConnected)) return
    await writeFiles(await load(), await loadSynced(), resolveFolders(projects, await checkouts()))
  }

  const syncFiles = (): Promise<void> =>
    serial(writePass).catch((error: unknown) => orca.log(`Could not write the to-do files: ${message(error)}`))

  let filesTimer: number | undefined
  function scheduleFiles(): void {
    clearTimeout(filesTimer)
    filesTimer = setTimeout(() => {
      filesTimer = undefined
      void syncFiles()
    }, FILES_DEBOUNCE_MS)
  }
  stopFiles = async () => {
    if (filesTimer === undefined) return
    clearTimeout(filesTimer)
    filesTimer = undefined
    await syncFiles()
  }
  /** Writes pending changes now, inside `serial`, so they land before a folder changes. */
  const flush = async (): Promise<void> => {
    if (filesTimer === undefined) return
    clearTimeout(filesTimer)
    filesTimer = undefined
    await writePass().catch((error: unknown) => orca.log(`Could not write the to-do files: ${message(error)}`))
  }

  /** Its file when its project is connected: the one it was synced as, else the `<REF>.md` it gets. */
  const fileOf = async (todo: Todo): Promise<string | undefined> => {
    const project = todo.project && todo.ref ? findProject(await loadProjects(), todo.project) : undefined
    if (!project || !isConnected(project)) return undefined
    const folder = resolveFolders([project], await checkouts().catch(() => [])).get(project.name.toLowerCase())
    return folder ? (pathOf(await loadSynced(), todo.id, folder.dir) ?? todoPath(folder.dir, todo.ref)) : undefined
  }

  /** Reads every connected folder, or only `project`'s, into the list. */
  const refreshFiles = (project?: string): Promise<{ summary: RefreshSummary; map: Folders }> =>
    serial(async () => {
      await migrate()
      const projects = await loadProjects()
      if (!projects.some(isConnected)) throw invalid('No project is connected to a folder: connect one in Manage projects')
      const target = project === undefined ? undefined : findProject(projects, project)
      if (project !== undefined && !target) throw invalid(`no project named ${project}; see projects.list`)
      if (target && !isConnected(target)) throw invalid(`${target.name} is not connected to a folder`)
      const map = resolveFolders(projects, await checkouts())
      const { summary } = await readFolders(map, target?.name.toLowerCase())
      return { summary, map }
    })

  // `project` reads only that project's folder.
  orca.panels.handle('todos.refresh', async (input) => {
    const { project } = fields(input)
    const name = typeof project === 'string' ? project.trim() : undefined
    if (project !== undefined && !name) throw invalid('project must be a project name from projects.list')
    return (await refreshFiles(name)).summary
  })
  orca.commands.register('kanso.refresh', async () => {
    const { summary, map } = await refreshFiles()
    const { added, updated, removed, errors } = summary
    const groups = new Map<string, string[]>()
    for (const e of errors) {
      const folder = [...map.values()].find((f) => e.file === f.dir || inDir(e.file, f.dir))
      const name = folder?.name ?? 'other'
      groups.set(name, [...(groups.get(name) ?? []), `${folder ? baseName(e.file) : e.file} (${e.error})`])
    }
    const failed = errors.length ? `; ${errors.length} file(s) not read: ${[...groups].map(([name, list]) => `${name}: ${list.join(', ')}`).join('; ')}` : ''
    return `Todo Kanso: ${added} added, ${updated} updated, ${removed} removed${failed}`
  })

  // Writes one new .md per task of a listed todo.txt into the project's folder, never touching the .txt, then reads the folder.
  orca.panels.handle('projects.importTodoTxt', (input) =>
    serial(async () => {
      await migrate()
      const projects = await loadProjects()
      const project = projectIn(projects, input)
      if (!isConnected(project)) throw invalid(`${project.name} is not connected to a folder`)
      const { file } = fields(input)
      if (typeof file !== 'string' || !file.trim()) throw invalid('file must be a todo.txt from the project status imports')
      const key = project.name.toLowerCase()
      const map = resolveFolders(projects, await checkouts())
      const folder = map.get(key)
      if (!folder) throw invalid(`${project.repo} is not open on this computer in Orca`)
      const imported = await loadImported()
      if (!(await importsOf(folder, imported)).some((i) => i.file === file.trim())) throw invalid(`${file.trim()} is not a todo.txt to import; see projects.list`)
      await flush()
      const path = `${folder.root.replace(/[\\/]+$/, '')}/${file.trim()}`
      const text = (await readText(path)) ?? ''
      const allDone = /(^|\/)done\.txt$/i.test(path)
      const taken = new Set((await readdir(folder.dir).catch(() => [])).map((n) => n.toLowerCase()))
      const now = Date.now()
      const created = new Set<string>()
      for (const task of parseTodoTxt(text)) {
        const base = kebabName(task.title)
        let name = `${base}.md`
        for (let n = 2; taken.has(name); n++) name = `${base}-${n}.md`
        taken.add(name)
        const done = allDone || task.status === 'done'
        const todo = {
          ...task,
          id: '',
          ref: '',
          status: done ? ('done' as const) : task.status,
          description: '',
          notes: `Source: ${file.trim()}`,
          createdAt: task.createdAt || now,
          updatedAt: now,
          doneAt: done ? (task.doneAt ?? now) : null
        }
        await ensureFile(`${folder.dir}/${name}`, serializeTodo(todo))
        created.add(`${folder.dir}/${name}`)
      }
      await orca.storage.set(IMPORTED_KEY, { ...imported, [path]: textHash(text) })
      const { summary, written } = await readFolders(map, key, created)
      return { project: (await infos([project], await load()))[0], read: summary, written }
    })
  )

  // `ref` such as "WEB-12" (any case) or `id`; `file` is its path when its project is connected to a folder.
  orca.panels.handle('todos.get', async (input) => {
    const { ref, id } = fields(input)
    if (typeof ref !== 'string' && typeof id !== 'string') throw invalid('pass ref (such as "WEB-12") or id')
    const todos = await load()
    const todo = typeof ref === 'string' ? findByRef(todos, ref) : todos.find((t) => t.id === id)
    if (!todo) throw invalid(typeof ref === 'string' ? `no to-do with ref ${ref}` : `no to-do with id ${id}`)
    const file = await fileOf(todo)
    const parent = parentOf(todos, todo)
    const family = {
      parent: parent ? { id: parent.id, ref: parent.ref, title: parent.title } : null,
      children: childrenOf(todos, todo.id).map((c) => ({ id: c.id, ref: c.ref, title: c.title, status: c.status }))
    }
    return file ? { ...todo, ...family, file } : { ...todo, ...family }
  })

  type Running = {
    terminalId: string | null
    chatId: string | null
    agent: string | null
    title: string | null
    state: AgentState
    workspaceId: string
    workspace: string
    branch: string | null
    sessionId: string | null
  }
  /** Agents with a terminal in every workspace, then Orca's chats; a workspace that cannot be listed is skipped. */
  const runningAgents = async (): Promise<Running[]> => {
    const found = await Promise.all(
      (await workspaces()).map(async (w) => {
        const { agents } = await orca.host.call('agents.list', { workspaceId: w.id }).catch(() => ({ agents: [] }))
        return agents.flatMap((a): Running[] =>
          a.terminalId
            ? [
                {
                  terminalId: a.terminalId,
                  chatId: null,
                  agent: a.agent,
                  title: a.title,
                  state: a.state,
                  workspaceId: w.id,
                  workspace: w.name,
                  branch: w.branch,
                  sessionId: a.sessionId ?? null
                }
              ]
            : []
        )
      })
    )
    const chats = (await chatAgents()).map(
      (c): Running => ({
        terminalId: null,
        chatId: c.chatId,
        agent: c.agent,
        title: c.title,
        state: c.state,
        workspaceId: c.workspaceId,
        workspace: c.workspace,
        branch: c.branch,
        sessionId: null
      })
    )
    return [...found.flat(), ...chats]
  }

  orca.panels.handle('agents.running', async () => (await runningAgents()).map(({ sessionId: _, ...agent }) => agent))

  /** Pastes `text` into the agent's terminal and submits it; Orca types only into the focused workspace's terminals, so another workspace's agent is shown first. */
  const pasteInto = async (agent: Running & { terminalId: string }, text: string, what: string): Promise<void> => {
    const context = await orca.host.call('workspace.readContext').catch(() => null)
    if (!context?.terminals.some((t) => t.id === agent.terminalId)) {
      await orca.host.call('terminal.focus', { terminalId: agent.terminalId }).catch(() => undefined)
    }
    // sendText takes at most 4096 characters: the one paste goes in chunks, submitted with the last.
    for (let start = 0; start < text.length; ) {
      let end = Math.min(start + PASTE_CHUNK, text.length)
      if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--
      const { accepted } = await host(
        `send ${what} to ${agent.agent ?? 'the agent'} in ${agent.workspace}`,
        orca.host.call('terminal.sendText', { terminalId: agent.terminalId, text: text.slice(start, end), enter: end === text.length })
      )
      if (!accepted) throw Object.assign(new Error(`The terminal in ${agent.workspace} did not take the text`), { code: 'action_failed' })
      start = end
    }
  }

  const agentIn = async (terminalId: string): Promise<Running & { terminalId: string }> => {
    const agent = (await runningAgents()).find((a) => a.terminalId === terminalId)
    if (!agent?.terminalId) throw invalid(`no agent runs in terminal ${terminalId}; pick one from agents.running`)
    return { ...agent, terminalId: agent.terminalId }
  }

  // Posts the hand-off into an agent already running — a chat through Orca's CLI, a terminal by paste — then links that session.
  orca.panels.handle('todos.send', async (input) => {
    const id = idOf(input)
    const todo = await todoOf(id)
    const chatId = optionalText(input, 'chatId')
    if (chatId !== undefined) {
      const chat = (await chatAgents()).find((c) => c.chatId === chatId)
      if (!chat) throw invalid(`no chat with id ${chatId}; pick one from agents.running`)
      await sendToChat(chat, handoffText(todo, await fileOf(todo), await load()))
      return link(id, {
        workspaceId: chat.workspaceId,
        workspace: chat.workspace,
        branch: chat.branch,
        agent: chat.agent,
        terminalId: null,
        chatId,
        sessionId: null,
        state: 'working'
      })
    }
    const terminalId = textOf(input, 'terminalId', 'a terminal id from agents.running, or pass chatId')
    const agent = await agentIn(terminalId)
    await pasteInto(agent, asPaste(handoffText(todo, await fileOf(todo), await load())), 'the to-do')
    return link(id, {
      workspaceId: agent.workspaceId,
      workspace: agent.workspace,
      branch: agent.branch,
      agent: agent.agent,
      terminalId,
      chatId: null,
      sessionId: agent.sessionId,
      state: 'working'
    })
  })

  // Pastes a brief for converting the connected folder's files that do not parse into an agent already running in a terminal.
  orca.panels.handle('projects.convert', async (input) => {
    const project = projectIn(await loadProjects(), input)
    const terminalId = textOf(input, 'terminalId', 'a terminal id from agents.running')
    if (!isConnected(project)) throw invalid(`${project.name} is not connected to a folder`)
    const files = (await loadStatus())[project.name.toLowerCase()]?.problems ?? []
    if (!files.length) throw invalid(`${project.folder} has no files that need converting`)
    const agent = await agentIn(terminalId)
    const brief = convertBrief({ repo: project.repo, folder: project.folder, project: project.name, files })
    await pasteInto(agent, asPaste(brief), 'the conversion brief')
    return { sent: true, files: files.length }
  })

  // Connects the folder like projects.connect, then pastes a brief for gathering the repo's existing to-do lists into an agent already running in a terminal.
  orca.panels.handle('projects.setup', async (input) => {
    const terminalId = textOf(input, 'terminalId', 'a terminal id from agents.running')
    const agent = await agentIn(terminalId)
    const { project, read, written } = await connect(input)
    const brief = setupBrief({ repo: project.repo ?? '', folder: project.folder ?? TODO_DIR, project: project.name })
    await pasteInto(agent, asPaste(brief), 'the setup brief')
    return { project, read, written, sent: true }
  })

  // Opens a to-do's file in an editor tab of the checkout that holds it.
  orca.panels.handle('todos.openFile', async (input) => {
    const todo = await todoOf(idOf(input))
    const file = await fileOf(todo)
    if (!file) throw invalid('this to-do has no file: its project is not connected to a folder')
    const { workspaces: rows } = await host('list workspaces', orca.host.call('workspace.list'))
    const w = rows
      .map((r) => ({ id: r.id, root: r.path.replace(/[\\/]+$/, ''), local: r.hostId === null || r.hostId === 'local' }))
      .find((r) => r.local && file.startsWith(`${r.root}/`))
    if (!w) throw invalid(`the repo of ${todo.project} is not open on this computer in Orca`)
    await host('open the to-do file', orca.host.call('editor.open', { workspaceId: w.id, path: file.slice(w.root.length + 1) }))
    return { opened: true }
  })

  // Gives existing to-dos their refs, oldest first, and every project they name a record (the colour it showed); then connects folders from the old setting.
  serial(async () => {
    const todos = await load()
    const synced = syncProjects(todos, await loadProjects())
    if (todos.some((t) => !t.ref) || synced.respelled) await save(todos)
    else if (synced.added) await orca.storage.set(PROJECTS_KEY, synced.projects)
  }).catch((error: unknown) => orca.log(`Could not give the to-dos their refs and projects: ${message(error)}`))
  serial(migrate).catch((error: unknown) => orca.log(`Could not connect the folders of file storage yet: ${message(error)}`))

  const loadNotes = async (): Promise<Note[]> => parseNotes(await orca.storage.get(NOTES_KEY))
  const changeNotes = <T>(fn: (notes: Note[]) => { notes: Note[]; result: T }): Promise<T> =>
    serial(async () => {
      const { notes, result } = fn(await loadNotes())
      await orca.storage.set(NOTES_KEY, notes)
      return result
    })
  const noteId = (input: unknown): string => {
    const id = fields(input).id
    if (typeof id !== 'string' || !id) throw invalid('id must be a note id from notes.list')
    return id
  }
  const noteText = (input: unknown, name: 'title' | 'body', required: boolean): string | undefined => {
    const value = fields(input)[name]
    if (value === undefined && !required) return undefined
    if (typeof value !== 'string') throw invalid(`${name} must be a string${name === 'body' ? ' of markdown' : ''}`)
    if (value.length > NOTE_MAX) throw invalid(`${name} must be under ${NOTE_MAX} characters`)
    return value
  }

  // Newest first.
  orca.panels.handle('notes.list', () => loadNotes())

  orca.panels.handle('notes.add', (input) => {
    const body = noteText(input, 'body', true) ?? ''
    const title = noteText(input, 'title', false)
    const { source } = fields(input)
    if (source !== undefined && source !== null && typeof source !== 'string') throw invalid('source must be a file name or null')
    return changeNotes((notes) => {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      const note = makeNote({ title, body, source: typeof source === 'string' ? source : null }, id, Date.now())
      return { notes: [note, ...notes], result: note }
    })
  })

  orca.panels.handle('notes.update', (input) => {
    const id = noteId(input)
    const title = noteText(input, 'title', false)
    const body = noteText(input, 'body', false)
    return changeNotes((notes) => {
      const current = notes.find((n) => n.id === id)
      if (!current) throw invalid(`no note with id ${id}`)
      const note = updateNote(current, { title, body }, Date.now())
      return { notes: notes.map((n) => (n.id === id ? note : n)), result: note }
    })
  })

  orca.panels.handle('notes.remove', (input) => {
    const id = noteId(input)
    return changeNotes((notes) => {
      if (!notes.some((n) => n.id === id)) throw invalid(`no note with id ${id}`)
      return { notes: notes.filter((n) => n.id !== id), result: { removed: 1 } }
    })
  })

  // Asked once by the panel: a fresh install (no to-dos, no notes) gets the Guide; an upgrade only gets the flag.
  orca.panels.handle('guide.firstRun', () =>
    serial(async () => {
      if ((await orca.storage.get(GUIDE_SEEN_KEY)) === true) return { show: false }
      const show = (await load()).length === 0 && (await loadNotes()).length === 0
      await orca.storage.set(GUIDE_SEEN_KEY, true)
      return { show }
    })
  )

  const refreshStatus = (): void => {
    load()
      .then((todos) => orca.host.call('statusBar.update', { id: STATUS_ITEM, ...statusBarText(todos), visible: true }))
      .catch((error: unknown) => orca.log(`Could not update the status bar item: ${error instanceof Error ? error.message : 'failed'}`))
  }
  orca.storage.onDidChange(({ key }) => {
    if (key === STORAGE_KEY) refreshStatus()
  })
  refreshStatus()
}
