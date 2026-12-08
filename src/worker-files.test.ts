import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { afterEach, assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import type { Todo } from './model'
import type { ProjectInfo } from './projects'
import type { RefreshSummary } from './todofile'
import * as workerModule from './worker'

/** The folder's files once the debounced writes match `want`, or as they are after 5 s. */
async function settledFiles(folder: string, want: string[]): Promise<string[]> {
  const deadline = Date.now() + 5000
  for (;;) {
    const have = (await readdir(folder).catch(() => [] as string[])).sort()
    if (have.join() === want.join() || Date.now() > deadline) return have
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}


// These tests mock the host, so the worker must not reach a real Orca's CLI for its chats.
process.env.ORCA_TODO_KANSO_CLI = 'off'

let worker: TestWorker | undefined
let dir: string | undefined
afterEach(async () => {
  await worker?.deactivate()
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = undefined
})

const invalid = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === 'invalid_params'
const listing = (path: string, project = 'web') => ({
  workspaces: [{ id: 'wt1', kind: 'worktree', name: 'main', project, projectId: 'p1', path, branch: 'main', hostId: 'local' }],
  truncated: false
})

test('every to-do gets a per-project ref; old ones are migrated oldest first; todos.get finds either way', async () => {
  const stored = [
    { id: 'b', title: 'Newer', project: 'web', createdAt: 2 },
    { id: 'a', title: 'Older', project: 'web', createdAt: 1 }
  ]
  worker = await mountWorker(workerModule, { host: mockHost({ storage: { todos: stored } }) })
  const added = (await worker.request('todos.add', { text: 'Third +Web' })) as Todo
  const loose = (await worker.request('todos.add', { text: 'Loose' })) as Todo
  assert.equal(added.ref, 'WEB-3')
  assert.equal(loose.ref, 'K-1')
  const list = (await worker.request('todos.list')) as Todo[]
  assert.deepEqual(Object.fromEntries(list.map((t) => [t.id, t.ref])), { a: 'WEB-1', b: 'WEB-2', [added.id]: 'WEB-3', [loose.id]: 'K-1' })

  assert.equal(((await worker.request('todos.get', { ref: 'web-2' })) as Todo).id, 'b')
  assert.equal(((await worker.request('todos.get', { id: 'a' })) as Todo).ref, 'WEB-1')
  assert.equal('file' in ((await worker.request('todos.get', { ref: 'WEB-1' })) as object), false)
  const moved = (await worker.request('todos.update', { id: 'a', project: 'api' })) as Todo
  assert.equal(moved.ref, 'API-1')
  const bad: Record<string, string>[] = [{}, { ref: 'WEB-1' }, { id: 'missing' }]
  for (const input of bad) await assert.rejects(worker.request('todos.get', input), invalid)
  await assert.rejects(worker.request('todos.refresh'), invalid)
})

test('send to session: lists running agents everywhere, pastes the hand-off (showing another workspace first), links the session', async () => {
  const agents = (p: { workspaceId: string }) => ({
    agents:
      p.workspaceId === 'wt1'
        ? [
            { terminalId: 'term_1', title: 'Claude', agent: 'claude', state: 'waiting', stateStartedAt: 1, sessionId: 's1' },
            { terminalId: null, title: null, agent: 'codex', state: 'done', stateStartedAt: 1 }
          ]
        : []
  })
  let focused = ['term_1']
  worker = await mountWorker(workerModule, {
    host: mockHost({
      results: {
        'workspace.list': listing('/src/web'),
        'agents.list': agents,
        'workspace.readContext': () => ({ workspaceId: 'wt1', branch: 'main', displayName: 'web', terminals: focused.map((id) => ({ id })) }),
        'terminal.focus': { focused: true },
        'terminal.sendText': { accepted: true }
      }
    })
  })
  assert.deepEqual(await worker.request('agents.running'), [
    { terminalId: 'term_1', chatId: null, agent: 'claude', title: 'Claude', state: 'waiting', workspaceId: 'wt1', workspace: 'web', branch: 'main' }
  ])
  const a = (await worker.request('todos.add', { text: 'Fix login +web' })) as Todo
  await worker.request('todos.update', { id: a.id, description: 'Line one\nLine two' })
  const sent = (await worker.request('todos.send', { id: a.id, terminalId: 'term_1' })) as Todo
  assert.deepEqual(worker.host.callsOf('terminal.sendText'), [
    { terminalId: 'term_1', text: '\x1b[200~Todo Kanso to-do WEB-1: Fix login\r\rLine one\rLine two\x1b[201~', enter: true }
  ])
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [], 'already in the focused workspace')
  assert.equal(sent.status, 'doing')
  assert.deepEqual(
    sent.sessions.map(({ at: _, ...s }) => s),
    [{ workspaceId: 'wt1', workspace: 'web', branch: 'main', agent: 'claude', terminalId: 'term_1', chatId: null, sessionId: 's1', state: 'working' }]
  )
  focused = []
  await worker.request('todos.send', { id: a.id, terminalId: 'term_1' })
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [{ terminalId: 'term_1' }], 'another workspace is shown first')
  await assert.rejects(worker.request('todos.send', { id: a.id, terminalId: 'term_x' }), invalid)
  await assert.rejects(worker.request('todos.send', { id: a.id }), invalid)
  assert.deepEqual(worker.refusals, [])
})

test('a connected project writes <REF>.md in its folder, Refresh reads edits and deletions back, and file names are kept', async () => {
  dir = await mkdtemp(`${tmpdir()}/kanso-test-`)
  const todos = `${dir}/.kanso/todos`
  worker = await mountWorker(workerModule, { host: mockHost({ results: { 'workspace.list': listing(dir) } }) })
  const a = (await worker.request('todos.add', { text: 'Fix: login #auth +web' })) as Todo
  await worker.request('todos.add', { text: 'Second +web' })
  await worker.request('todos.add', { text: 'Not in a repo' })
  const connected = (await worker.request('projects.connect', { name: 'web' })) as { project: ProjectInfo; read: RefreshSummary; written: number }
  assert.deepEqual([connected.project.repo, connected.project.folder, connected.project.sync?.state, connected.written], ['web', '.kanso/todos', 'ok', 2])
  assert.deepEqual(connected.read, { added: 0, updated: 0, removed: 0, errors: [] })
  assert.deepEqual((await readdir(todos)).sort(), ['WEB-1.md', 'WEB-2.md'])
  const text = await readFile(`${todos}/WEB-1.md`, 'utf8')
  assert.match(text, /^---\nid: .+\nref: WEB-1\ntitle: "Fix: login"\nstatus: ready\npriority:\nlabels: \[auth\]\n/)
  assert.equal(((await worker.request('todos.get', { ref: 'WEB-1' })) as { file?: string }).file, `${todos}/WEB-1.md`)

  await writeFile(`${todos}/WEB-1.md`, text.replace('status: ready', 'status: review').replace('## Notes\n', 'Repro steps\n\n## Notes\n\nfrom the file'))
  await rm(`${todos}/WEB-2.md`)
  await writeFile(`${todos}/idea.md`, '---\ntitle: From an agent\n---\n')
  assert.deepEqual(await worker.request('todos.refresh'), { added: 1, updated: 1, removed: 1, errors: [] })
  const list = (await worker.request('todos.list')) as Todo[]
  assert.deepEqual(list.map((t) => [t.ref, t.title, t.status]).sort(), [
    ['K-1', 'Not in a repo', 'ready'],
    ['WEB-1', 'Fix: login', 'review'],
    ['WEB-3', 'From an agent', 'ready']
  ])
  const updated = list.find((t) => t.id === a.id)!
  assert.equal(updated.description, 'Repro steps')
  assert.equal(updated.notes, 'from the file')
  // The agent's file keeps its name and its bytes until it changes in Kanso.
  assert.deepEqual(await settledFiles(todos, ['WEB-1.md', 'idea.md']), ['WEB-1.md', 'idea.md'])
  assert.equal(await readFile(`${todos}/idea.md`, 'utf8'), '---\ntitle: From an agent\n---\n')
  const idea = list.find((t) => t.ref === 'WEB-3')!
  assert.equal(((await worker.request('todos.get', { id: idea.id })) as { file?: string }).file, `${todos}/idea.md`)

  await worker.request('todos.update', { id: a.id, project: null })
  await worker.request('todos.refresh')
  assert.deepEqual(await settledFiles(todos, ['idea.md']), ['idea.md'])
  assert.deepEqual(await worker.request('todos.refresh'), { added: 0, updated: 0, removed: 0, errors: [] })
  assert.deepEqual(worker.refusals, [])
})

test('connecting never rewrites files already in the folder; a Kanso edit writes only that file', async () => {
  dir = await mkdtemp(`${tmpdir()}/kanso-test-`)
  const docs = `${dir}/docs`
  await mkdir(docs, { recursive: true })
  const plain = '# Launch checklist\n\nBook the venue first.\n'
  const fronted = '---\ntitle: Ship docs\nowner: sam\n---\nWrite the guide.\n'
  await writeFile(`${docs}/launch-checklist.md`, plain)
  await writeFile(`${docs}/ship-docs.md`, fronted)
  const unchanged = async (why: string, files = ['launch-checklist.md', 'ship-docs.md']): Promise<void> => {
    for (const name of files) assert.equal(await readFile(`${docs}/${name}`, 'utf8'), name === 'ship-docs.md' ? fronted : plain, `${name} ${why}`)
  }
  worker = await mountWorker(workerModule, { host: mockHost({ results: { 'workspace.list': listing(dir) } }) })
  const own = (await worker.request('todos.add', { text: 'Release notes +web' })) as Todo
  const connected = (await worker.request('projects.connect', { name: 'web', folder: 'docs' })) as { project: ProjectInfo; read: RefreshSummary; written: number }
  assert.deepEqual(connected.read, { added: 2, updated: 0, removed: 0, errors: [] })
  assert.deepEqual([connected.written, connected.project.sync?.state, connected.project.sync?.files], [1, 'ok', 3])
  await unchanged('after connect')
  assert.deepEqual((await readdir(docs)).sort(), ['WEB-1.md', 'launch-checklist.md', 'ship-docs.md'])
  const list = (await worker.request('todos.list')) as Todo[]
  const launch = list.find((t) => t.title === 'Launch checklist')!
  const ship = list.find((t) => t.title === 'Ship docs')!
  assert.match(launch.ref, /^WEB-[23]$/)
  assert.match(ship.ref, /^WEB-[23]$/)
  assert.equal(launch.description, 'Book the venue first.')
  assert.equal(((await worker.request('todos.get', { id: launch.id })) as { file?: string }).file, `${docs}/launch-checklist.md`)

  assert.deepEqual(await worker.request('todos.refresh'), { added: 0, updated: 0, removed: 0, errors: [] })
  await unchanged('after Refresh')
  await worker.request('todos.update', { id: own.id, title: 'Release notes v2' })
  const added = (await worker.request('todos.add', { text: 'Plan the launch +web' })) as Todo
  assert.equal(added.ref, 'WEB-4')
  assert.deepEqual(await settledFiles(docs, ['WEB-1.md', 'WEB-4.md', 'launch-checklist.md', 'ship-docs.md']), ['WEB-1.md', 'WEB-4.md', 'launch-checklist.md', 'ship-docs.md'])
  assert.match(await readFile(`${docs}/WEB-1.md`, 'utf8'), /\ntitle: Release notes v2\n/)
  await unchanged('after a sync pass')

  await worker.request('todos.update', { id: ship.id, status: 'doing' })
  await worker.request('todos.refresh')
  const text = await readFile(`${docs}/ship-docs.md`, 'utf8')
  assert.match(text, new RegExp(`^---\\nid: .+\\nref: ${ship.ref}\\ntitle: Ship docs\\nstatus: doing\\n`))
  assert.match(text, /\nowner: sam\n---\n\nWrite the guide\.\n/)
  await unchanged('when another to-do is edited', ['launch-checklist.md'])
  assert.deepEqual(worker.refusals, [])
})

test('board.open opens the large view on an empty .kanso/To-dos of the focused workspace, kept out of git and reused', async () => {
  dir = await mkdtemp(`${tmpdir()}/kanso-test-`)
  let context: unknown = { workspaceId: 'wt1', branch: 'main', displayName: 'web', terminals: [] }
  worker = await mountWorker(workerModule, {
    host: mockHost({ results: { 'workspace.list': listing(dir), 'workspace.readContext': () => context, 'editor.open': { opened: true } } })
  })
  assert.deepEqual(await worker.request('board.open'), { opened: true })
  assert.deepEqual(worker.host.callsOf('editor.open'), [{ workspaceId: 'wt1', path: '.kanso/To-dos' }])
  assert.equal(await readFile(`${dir}/.kanso/To-dos`, 'utf8'), '')
  assert.match(await readFile(`${dir}/.kanso/.gitignore`, 'utf8'), /\nTo-dos\n\.gitignore\n$/)

  await writeFile(`${dir}/.kanso/.gitignore`, 'mine\n')
  await worker.request('board.open')
  assert.equal(await readFile(`${dir}/.kanso/.gitignore`, 'utf8'), 'mine\n', 'an existing file is never overwritten')
  assert.deepEqual((await readdir(`${dir}/.kanso`)).sort(), ['.gitignore', 'To-dos'])
  assert.equal(worker.host.callsOf('editor.open').length, 2)

  context = null
  await assert.rejects(worker.request('board.open'), invalid)
  assert.deepEqual(worker.refusals, [])
})
