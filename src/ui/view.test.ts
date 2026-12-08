import { assert, test } from 'orca/testing'
import { TAG_COLORS, tagColor, type Session, type Status, type Todo } from '../model'
import { linkIcon } from './links'
import {
  ago,
  boardHtml,
  canNest,
  parentItems,
  parentLabelHtml,
  parentLinkHtml,
  subChipHtml,
  subIssuesHtml,
  detailsAgentHtml,
  detailsDatesHtml,
  detailsHtml,
  detailsLabelsHtml,
  detailsLinksHtml,
  detailsPriorityHtml,
  detailsStatusHtml,
  exactTime,
  filterNoteHtml,
  footHtml,
  headerHtml,
  listHtml,
  markdownViewHtml,
  newProjectHtml,
  pageNavHtml,
  paletteHtml,
  parseTagInput,
  menuHtml,
  priorityItems,
  priorityMenuHtml,
  scopeItems,
  scopePickerHtml,
  projectActions,
  connectAgentItems,
  connectFolderFor,
  connectFolderItems,
  connectPageHtml,
  connectProjectFor,
  connectProjectItems,
  connectRepoFor,
  connectRepoItems,
  connectResultLine,
  detailsFileHtml,
  folderHint,
  projectsPageHtml,
  type ConnectView,
  projectStatusHtml,
  refreshOf,
  CONVERT_MENU,
  projectMark,
  projectRowsHtml,
  refChipHtml,
  repoItems,
  runningItems,
  settingsHtml,
  tabsHtml,
  type AgentPanel,
  type RunningAgent
} from './view'

const todo = (over: Partial<Todo>): Todo => ({
  id: 'x',
  ref: '',
  title: 'x',
  status: 'ready',
  priority: null,
  tags: [],
  description: '',
  notes: '',
  links: [],
  sessions: [],
  project: null,
  order: 0,
  createdAt: 0,
  updatedAt: 0,
  doneAt: null,
  parentId: null,
  ...over
})

const actions = (html: string): string[] => [...html.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1])
const colorsIn = (html: string): string[] => [...html.matchAll(/data-color="([^"]+)"/g)].map((m) => m[1])
const dropZones = (html: string): string[] => [...html.matchAll(/data-drop-status="([^"]+)"/g)].map((m) => m[1])
const picks = (html: string): string[] =>
  [...html.matchAll(/data-action="menu-pick" data-menu="([^"]+)" data-value="([^"]*)"/g)].map((m) => `${m[1]}:${m[2]}`)
const selectedPicks = (html: string): string[] =>
  [...html.matchAll(/aria-selected="true" data-action="menu-pick" data-menu="[^"]+" data-value="([^"]*)"/g)].map((m) => m[1])

test('links show as chips that open on a click: one on a row, all in the details', () => {
  const links = ['https://github.com/acme/web/pull/7', 'https://github.com/acme/web', 'https://docs.dev/guide']
  const row = listHtml([todo({ id: 'a', links })], 'active', '', 'any', {})
  assert.deepEqual(actions(row), ['toggle', 'open', 'link', 'cycle'])
  assert.match(row, /data-action="link" data-href="https:\/\/github.com\/acme\/web\/pull\/7"[^>]*>.*<span>web#7<\/span>/)
  assert.match(row, /class="more"[^>]*>\+2</)
  assert.equal(actions(detailsLinksHtml(todo({ links }))).filter((a) => a === 'link-remove').length, 3)
  assert.match(detailsLinksHtml(todo({ links })), /<span>acme\/web#7<\/span>/)
  assert.match(boardHtml([todo({ links })], '', 'any', {}), /data-action="link"/)
})

test('a row ticks only from its box, opens details from its title, drags, and has no delete', () => {
  const html = listHtml([todo({ id: 'a', title: 'Fix login', tags: ['auth'], priority: 'high' })], 'active', '', 'any', {})
  assert.deepEqual(actions(html), ['toggle', 'open', 'cycle'])
  assert.match(html, /class="row" draggable="true" data-drag-id="a"/)
  assert.match(html, /role="checkbox" aria-checked="false" data-status="ready" aria-label="Fix login"/)
  assert.match(html, /data-action="open"[^>]*><span class="title-text">Fix login<\/span>/)
})

test('Active groups In review, In progress, Ready; Backlog and Done have tabs of their own', () => {
  const list = [
    todo({ id: 'a', status: 'doing' }),
    todo({ id: 'b' }),
    todo({ id: 'r', status: 'review' }),
    todo({ id: 'k', status: 'backlog' }),
    todo({ id: 'c', status: 'done', doneAt: 1 })
  ]
  const active = listHtml(list, 'active', '', 'any', {})
  assert.deepEqual(dropZones(active), ['review', 'doing', 'ready'])
  assert.match(active, /aria-checked="mixed" data-status="review"/)
  assert.match(active, /aria-checked="mixed" data-status="doing"/)
  assert.deepEqual(dropZones(listHtml(list, 'backlog', '', 'any', {})), ['backlog'])
  assert.deepEqual(dropZones(listHtml(list, 'all', '', 'any', {})), ['review', 'doing', 'ready', 'backlog', 'done'])
  assert.ok(!listHtml([todo({})], 'active', '', 'any', {}).includes('class="group"'), 'one status, no headers')
})

test('the status icon is a checkbox per status, on rows and on cards', () => {
  const list = (['backlog', 'ready', 'doing', 'review', 'done'] as const).map((status) => todo({ id: status, title: status, status, doneAt: status === 'done' ? 1 : null }))
  const states = (html: string): string[] =>
    [...html.matchAll(/class="status-icon" type="button" role="checkbox" aria-checked="([a-z]+)" data-status="([a-z]+)"/g)].map((m) => `${m[2]}:${m[1]}`)
  const rows = listHtml(list, 'all', '', 'any', {})
  assert.deepEqual(states(rows), ['review:mixed', 'doing:mixed', 'ready:false', 'backlog:false', 'done:true'])
  assert.match(rows, /data-status="done" aria-label="done" title="Done: click to mark ready" data-action="toggle" data-id="done"><svg viewBox="0 0 14 14"/)
  assert.match(rows, /data-status="doing" aria-label="doing" title="In progress: click to mark done"/)
  const board = boardHtml(list, '', 'any', {})
  assert.deepEqual(states(board), ['backlog:false', 'ready:false', 'doing:mixed', 'review:mixed', 'done:true'])
  assert.match(board, /<div class="card-head"><button class="status-icon"[^>]*data-action="toggle" data-id="doing">.*<\/button><p class="card-title"><span>doing<\/span><\/p>/)
})

test('a to-do ticked done a moment ago stays where it was, drawn done, until it is let go', () => {
  const list = [todo({ id: 'a', status: 'done', doneAt: 1 }), todo({ id: 'b' })]
  const leaving = new Map<string, Status>([['a', 'doing']])
  const active = listHtml(list, 'active', '', 'any', {}, true, leaving)
  assert.deepEqual(dropZones(active), ['doing', 'ready'])
  assert.match(active, /data-drop-status="doing"><div class="row is-done is-leaving" draggable="true" data-drag-id="a">\s*<button class="status-icon"[^>]*aria-checked="true" data-status="done"/)
  assert.ok(!listHtml(list, 'active', '', 'any', {}).includes('data-drag-id="a"'), 'let go: it leaves Active')
  assert.match(boardHtml(list, '', 'any', {}, true, leaving), /data-drop-status="doing"><article class="card is-done is-leaving"[^>]*data-drag-id="a"/)
  assert.ok(!listHtml([todo({ id: 'a' })], 'active', '', 'any', {}, true, leaving).includes('is-leaving'), 'reopened meanwhile: drawn as it is')
})

test('labels are a hairline pill with a dot and the name without #, projects a square and a name, priority a coloured pill, checklists show progress', () => {
  const html = listHtml(
    [todo({ tags: ['auth', 'web'], priority: 'high', description: '- [x] a\n- [ ] b', notes: '- [ ] c' })],
    'active',
    '',
    'any',
    { web: 'green' }
  )
  assert.ok(!html.includes('#auth'), 'no hashtag')
  assert.match(html, /<span class="label" data-color="[a-z]+">auth<\/span><span class="label" data-color="green">web<\/span>/)
  assert.match(listHtml([todo({ project: 'Web' })], 'active', '', 'any', {}), /<span class="project" data-color="[a-z]+" title="Project: Web"><span class="dot"><\/span>Web<\/span>/)
  assert.match(html, /<span class="chip" data-color="red">High<\/span>/)
  assert.match(html, /class="progress"[^>]*>.*1\/3<\/span>/)
  assert.ok(colorsIn(html).every((c) => TAG_COLORS.some((p) => p === c)), 'only pastel palette colours')
})

test('the board has a drop column per status with draggable cards that open details', () => {
  const html = boardHtml([todo({ id: 'a', status: 'doing', title: 'Card' }), todo({ id: 'b' })], '', 'any', {})
  assert.deepEqual(dropZones(html), ['backlog', 'ready', 'doing', 'review', 'done'])
  assert.match(html, /class="card" draggable="true" data-drag-id="a" data-action="open" data-id="a"/)
  assert.match(html, /In progress<span class="n">1<\/span>/)
  assert.match(html, /Drop here/)
})

test('details: status and priority pills, description, notes, labels, palette and delete', () => {
  const t = todo({ id: 'a', status: 'doing', priority: 'low', tags: ['auth'] })
  const page = detailsHtml(t, 'panel')
  assert.ok(actions(page).includes('delete'))
  assert.match(page, /<div class="d-nav"><button class="back" type="button" data-action="close"[^>]*><svg[^>]*>.*<\/svg>To-dos<\/button><span id="d-ref" class="d-ref"><\/span><\/div>/)
  assert.ok(page.indexOf('id="d-description"') < page.indexOf('id="d-notes"'), 'notes sit below')
  assert.match(detailsStatusHtml(t), /aria-checked="true" data-color="yellow" data-action="set-status" data-value="doing">In progress/)
  assert.match(detailsPriorityHtml(t), /aria-checked="true" data-color="blue"[^>]*>Low</)
  assert.deepEqual(actions(detailsLabelsHtml(t, {}, null)), ['tag-palette', 'tag-remove'])
  assert.deepEqual(colorsIn(paletteHtml('auth', 'teal')), [...TAG_COLORS])
  assert.match(detailsHtml(t, 'board'), /data-action="close" aria-label="Close"/)
})

test('an empty description or notes field invites editing; a filled one renders markdown', () => {
  assert.match(markdownViewHtml('notes', ' '), /data-action="edit-field" data-field="notes">Add notes…/)
  const html = markdownViewHtml('description', '- [ ] step')
  assert.match(html, /data-action="edit-field" data-field="description"/)
  assert.match(html, /data-action="check-item" data-field="description" data-index="0"/)
})

test('clearing done asks first', () => {
  assert.deepEqual(actions(footHtml(2, false)), ['clear'])
  assert.deepEqual(actions(footHtml(2, true)), ['clear-cancel', 'clear-confirm'])
  assert.equal(footHtml(0, false), '')
})

test('titles and labels are escaped, not injected', () => {
  const html = listHtml([todo({ title: '<img src=x onerror=alert(1)>', tags: ['"x'] })], 'all', '', 'any', {})
  assert.ok(!html.includes('<img'))
  assert.ok(html.includes('&lt;img'))
  assert.ok(!boardHtml([todo({ title: '<b>' })], '', 'any', {}).includes('<b>'))
  assert.ok(!detailsHtml(todo({ title: '"><script>' }), 'panel').includes('<script>'))
  assert.ok(!detailsLabelsHtml(todo({ tags: ['<b>'] }), {}, null).includes('<b>'))
})

test('the tabs, header and footer agree; a priority filter only narrows the list, and says so', () => {
  const list = [
    todo({ id: 'a', priority: 'high', status: 'doing' }),
    todo({ id: 'b', priority: 'high', status: 'done', doneAt: 1 }),
    todo({ id: 'c', priority: 'low' })
  ]
  assert.match(headerHtml(list, 'light', false), /1 of 3 done · 33%/)
  assert.match(
    tabsHtml(list, 'active'),
    /Active<span class="n">2<\/span>.*Backlog<span class="n">0<\/span>.*Done<span class="n">1<\/span>.*All<span class="n">3<\/span>/s
  )
  assert.deepEqual(
    priorityItems(list, 'active').map((o) => [o.value, o.label, o.hint]),
    [
      ['any', 'Any priority', undefined],
      ['high', 'High', '1'],
      ['med', 'Medium', '0'],
      ['low', 'Low', '1'],
      ['none', 'No priority', '0']
    ]
  )
  const off = priorityMenuHtml(list, 'active', 'any', false, -1)
  assert.match(off, /^<div class="menu priority" data-menu="priority"><button class="menu-button"[^>]*aria-expanded="false"[^>]*><span class="menu-button-label">Priority<\/span>/)
  assert.ok(!off.includes('menu-list'), 'closed: no list')
  const on = priorityMenuHtml(list, 'active', 'high', true, 0)
  assert.match(on, /class="menu priority is-on"[^>]*>.*aria-expanded="true"[^>]*><span class="menu-button-label"><span class="chip" data-color="red">High<\/span><\/span>/s)
  assert.deepEqual(picks(on), ['priority:any', 'priority:high', 'priority:med', 'priority:low', 'priority:none'])
  assert.deepEqual(selectedPicks(on), ['high'])
  assert.match(on, /class="menu-item is-active"[^>]*data-value="any"/)
  assert.match(
    on,
    /data-value="high"><span class="menu-tick"><svg[^>]*>.*<\/svg><\/span><span class="menu-mark" aria-hidden="true"><span class="menu-dot" data-color="red"><\/span><\/span><span class="menu-label">High<\/span><span class="menu-hint">1<\/span>/
  )
  assert.match(on, /data-value="med"><span class="menu-tick"><\/span>/, 'a tick only on the current item')
  assert.deepEqual([...on.matchAll(/class="menu-dot" data-color="([a-z]+)"/g)].map((m) => m[1]), ['red', 'orange', 'blue', 'gray'])
  assert.match(on, /data-value="any"><span class="menu-tick"><\/span><span class="menu-mark" aria-hidden="true"><\/span><span class="menu-label">/, 'Any keeps the labels lined up')
  assert.match(priorityMenuHtml(list, 'active', 'none', false, -1), /<span class="chip" data-color="gray">No priority<\/span>/)
  assert.equal(filterNoteHtml(2, 2, 'any'), '')
  assert.match(filterNoteHtml(1, 2, 'none'), /Only <strong>No priority<\/strong> · 1 of 2.*data-action="clear-priority"/)
})

test('the header shows progress: a bar split by status, n of m done and a legend, without priority counts', () => {
  const list = [
    todo({ id: 'a', status: 'done', doneAt: 1 }),
    todo({ id: 'b', status: 'done', doneAt: 1 }),
    todo({ id: 'c', status: 'review', priority: 'high' }),
    todo({ id: 'd', status: 'doing', priority: 'low' }),
    todo({ id: 'e' })
  ]
  const html = headerHtml(list, 'light', false)
  const segments = [...html.matchAll(/class="seg" data-status="([a-z]+)" data-n="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`)
  assert.deepEqual(segments, ['done:2', 'review:1', 'doing:1', 'ready:1'], 'status order, empty statuses left out')
  assert.match(html, /role="progressbar" aria-label="Done" aria-valuemin="0" aria-valuemax="5" aria-valuenow="2" aria-valuetext="2 of 5 done"/)
  assert.match(html, /<span>2 of 5 done · 40%<\/span>/)
  const legend = [...html.matchAll(/class="legend-item" data-status="([a-z]+)" title="(\d+) [^"]+"/g)].map((m) => `${m[1]}:${m[2]}`)
  assert.deepEqual(legend, segments)
  assert.match(html, /<span class="sr-only"> in review<\/span>/)
  assert.ok(!/high|low|med/.test(html), 'no priority counts')
  const empty = headerHtml([], 'light', false)
  assert.match(empty, /aria-valuemax="0" aria-valuenow="0" aria-valuetext="0 of 0 done"><\/div>/, 'an empty bar')
  assert.match(empty, /Nothing to do yet/)
  assert.ok(!empty.includes('class="legend"'))
})

test('the header toggles between list and board; only the panel offers the large view, after the toggle', () => {
  assert.match(headerHtml([], 'light', false, '<h1>x</h1>', 'list'), /data-action="layout" data-value="board" aria-label="Board view"/)
  assert.match(headerHtml([], 'light', false, '<h1>x</h1>', 'board'), /data-action="layout" data-value="list" aria-label="List view"/)
  assert.ok(!headerHtml([], 'light', false).includes('data-action="layout"'))
  const panel = headerHtml([], 'light', false, '<h1>x</h1>', 'list', 'off', null, true)
  assert.match(panel, /data-action="layout"[^>]*>.*<\/button>\n  <button class="icon-btn expand-btn" type="button" data-action="expand" aria-label="Open large" title="Open large"><svg/)
  assert.ok(!headerHtml([], 'light', false, '<h1>x</h1>', 'board').includes('data-action="expand"'))
})

test('empty states say why the list is empty', () => {
  assert.match(listHtml([], 'active', '', 'any', {}), /All clear/)
  assert.match(listHtml([todo({})], 'active', 'zzz', 'any', {}), /No matches/)
  assert.match(listHtml([todo({})], 'active', '', 'med', {}), /No to-dos with Medium priority.*Clear the filter/s)
  assert.match(listHtml([todo({ priority: 'med' })], 'all', '', 'none', {}), /No to-dos without a priority/)
})

test('an empty, unconnected project offers to connect a folder; one with to-dos or a search does not', () => {
  const offer = listHtml([], 'active', '', 'any', {}, true, new Map(), {}, false, [], 'Web')
  assert.match(offer, /All clear.*Keep this project's to-dos in a repo\? <button class="link-btn" type="button" data-action="connect" data-tag="Web">Connect a folder<\/button>/s)
  assert.match(listHtml([], 'done', '', 'any', {}, true, new Map(), {}, false, [], 'Web'), /data-action="connect"/)
  assert.ok(!listHtml([], 'active', '', 'any', {}).includes('data-action="connect"'), 'no project to offer')
  assert.ok(!listHtml([todo({ status: 'done' })], 'active', '', 'any', {}, true, new Map(), {}, false, [], 'Web').includes('data-action="connect"'), 'it has to-dos')
  assert.ok(!listHtml([], 'active', 'zzz', 'any', {}, true, new Map(), {}, false, [], 'Web').includes('data-action="connect"'), 'a search says no matches')
})

test('typed tags and relative times', () => {
  assert.deepEqual(parseTagInput('#Backend, urgent  #backend #'), ['backend', 'urgent'])
  assert.equal(ago(0, 30_000), 'just now')
  assert.equal(ago(0, 5 * 60_000), '5m ago')
  assert.equal(ago(0, 3 * 3_600_000), '3h ago')
  assert.equal(ago(0, 2 * 86_400_000), '2d ago')
})

test('details show created, updated when it differs, and completed, each with the exact time on hover', () => {
  const created = new Date(2026, 11, 3, 0, 12).getTime()
  const now = created + 3 * 86_400_000
  const names = (html: string): string[] => [...html.matchAll(/prop-name">([^<]+)/g)].map((m) => m[1])
  assert.equal(exactTime(created), '3 Dec 2026, 00:12')
  const fresh = detailsDatesHtml(todo({ createdAt: created, updatedAt: created + 30_000 }), now)
  assert.deepEqual(names(fresh), ['Created'])
  assert.match(fresh, /<time datetime="[^"]+" title="3 Dec 2026, 00:12">3d ago<\/time>/)
  const edited = detailsDatesHtml(todo({ createdAt: created, updatedAt: now - 5 * 60_000 }), now)
  assert.deepEqual(names(edited), ['Created', 'Updated'])
  assert.match(edited, /title="[^"]+">5m ago</)
  const done = todo({ status: 'done', createdAt: created, updatedAt: now - 60_000, doneAt: now - 60_000 })
  assert.deepEqual(names(detailsDatesHtml(done, now)), ['Created', 'Completed'], 'updated by completing says it once')
  assert.deepEqual(names(detailsDatesHtml({ ...done, updatedAt: now }, now)), ['Created', 'Updated', 'Completed'])
})

test('projects show as a dot and name unless the view is focused on one; the picker lists projects and repos', () => {
  const t = todo({ project: 'Nova', links: ['https://github.com/acme/web/pull/7'] })
  assert.match(listHtml([t], 'active', '', 'any', {}), /class="project" data-color="[a-z]+"[^>]*><span class="dot"><\/span>Nova</)
  assert.ok(!listHtml([t], 'active', '', 'any', {}, false).includes('class="project"'))
  assert.match(boardHtml([t], '', 'any', {}), /Nova/)
  const items = scopeItems([t, todo({ project: 'Atlas' })], 'project:Nova')
  assert.deepEqual(
    items.map((i) => [i.value, i.label, i.group, i.hint]),
    [
      ['all', 'All work', undefined, '2'],
      ['project:Atlas', 'Atlas', 'Projects', '1'],
      ['project:Nova', 'Nova', 'Projects', '1'],
      ['none', 'No project', 'Projects', '0'],
      ['repo:acme/web', 'acme/web', 'Repositories', '1'],
      ['manage-projects', 'Manage projects…', undefined, undefined]
    ]
  )
  assert.equal(items[0].mark, undefined)
  assert.equal(items[2].mark, projectMark('Nova'))
  assert.match(items[2].mark ?? '', new RegExp(`class="project" data-color="${tagColor('nova', {})}"`), 'the colour of its row chip')
  assert.match(items[3].mark ?? '', /class="project is-none"/)
  assert.equal(items[4].mark, linkIcon('repo'))
  const closed = scopePickerHtml([t, todo({ project: 'Atlas' })], 'project:Nova')
  assert.match(closed, /class="menu scope"[^>]*><button class="menu-button" type="button" data-action="menu" data-value="scope" aria-haspopup="listbox" aria-expanded="false"/)
  assert.match(closed, /<span class="menu-button-label">Nova<\/span>/)
  assert.ok(!closed.includes('menu-list'))
  const open = scopePickerHtml([t, todo({ project: 'Atlas' })], 'project:Nova', true, 1)
  assert.deepEqual(picks(open), ['scope:all', 'scope:project:Atlas', 'scope:project:Nova', 'scope:none', 'scope:repo:acme/web', 'scope:manage-projects'])
  assert.match(open, /<div class="menu-sep" role="separator"><\/div><button class="menu-item"[^>]*data-value="manage-projects">/, 'last, under a hairline')
  assert.deepEqual(selectedPicks(open), ['project:Nova'])
  assert.match(open, /All work.*<div class="menu-group" role="presentation">Projects<\/div>.*Atlas.*No project.*<div class="menu-group" role="presentation">Repositories<\/div>.*acme\/web/s)
  assert.match(open, /class="menu-item is-active"[^>]*data-value="project:Atlas"/)
  assert.match(open, /data-value="project:Nova"><span class="menu-tick"><svg[^>]*>.*?<\/svg><\/span><span class="menu-mark" aria-hidden="true"><span class="project"[^>]*><span class="dot"><\/span><\/span><\/span><span class="menu-label">Nova<\/span><span class="menu-hint">1<\/span>/)
  assert.deepEqual(
    scopeItems([], 'project:Gone').map((i) => [i.value, i.label, i.group, i.hint]),
    [
      ['all', 'All work', undefined, '0'],
      ['project:Gone', 'Gone', 'Projects', '0'],
      ['none', 'No project', 'Projects', '0'],
      ['manage-projects', 'Manage projects…', undefined, undefined]
    ],
    'a focused project stays listed'
  )
  assert.match(scopePickerHtml([], 'repo:acme/gone'), /menu-button-label">acme\/gone</, 'so does a focused repo')
  // Records: a project without to-dos is listed with its own colour; a linked repo is a repo focus.
  const records = [
    { name: 'Docs', color: 'teal' as const, repo: 'acme/docs', folder: null, createdAt: 0 },
    { name: 'Nova', color: 'pink' as const, repo: null, folder: null, createdAt: 0 }
  ]
  const withRecords = scopeItems([t], 'all', records)
  assert.deepEqual(withRecords.map((i) => [i.value, i.hint]), [
    ['all', '1'],
    ['project:Docs', '0'],
    ['project:Nova', '1'],
    ['none', '0'],
    ['repo:acme/docs', '0'],
    ['repo:acme/web', '1'],
    ['manage-projects', undefined]
  ])
  assert.match(withRecords[2].mark ?? '', /data-color="pink"/)
  assert.match(listHtml([t], 'active', '', 'any', {}, true, new Map(), { nova: 'pink' }), /class="project" data-color="pink" title="Project: Nova"/)
})

test('the picker drops repos only done to-dos link to, keeps linked or focused ones, and shortens local paths', () => {
  const done = todo({ status: 'done', links: ['https://github.com/acme/old/pull/1'] })
  const open = todo({ project: 'Tools', links: ['https://github.com/acme/web/pull/2'] })
  const records = [{ name: 'Tools', color: 'teal' as const, repo: '/Users/sam/Workspaces/agent-monitor', folder: null, createdAt: 0 }]
  const repos = (scope: 'all' | `repo:${string}`) =>
    scopeItems([done, open], scope, records).filter((i) => i.group === 'Repositories').map((i) => [i.value, i.label, i.hint, i.title])
  assert.deepEqual(repos('all'), [
    ['repo:/Users/sam/Workspaces/agent-monitor', 'agent-monitor', '1', '/Users/sam/Workspaces/agent-monitor'],
    ['repo:acme/web', 'acme/web', '1', undefined]
  ])
  assert.deepEqual(repos('repo:acme/old').map((r) => r[0]), ['repo:/Users/sam/Workspaces/agent-monitor', 'repo:acme/old', 'repo:acme/web'], 'kept while in focus')
  const linkedOnly = scopeItems([], 'all', records).filter((i) => i.group === 'Repositories')
  assert.deepEqual(linkedOnly.map((i) => i.hint), ['0'], 'a project still links it')
  const html = menuHtml('scope', 'x', scopeItems([done, open], 'all', records), 'all', true, -1)
  assert.match(html, /title="\/Users\/sam\/Workspaces\/agent-monitor"><span class="menu-tick">/)
  assert.match(projectRowsHtml({ projects: [{ ...records[0], open: 1, total: 1, sync: null }], menu: null, renaming: null, palette: null, confirming: null }), /<span class="proj-repo" title="\/Users\/sam\/Workspaces\/agent-monitor">agent-monitor<\/span>/)
})

test('menus escape their labels and values', () => {
  const html = menuHtml('x', 'X', [{ value: '"><b>', label: '<i>', group: '<g>' }], '', true, -1)
  assert.ok(!html.includes('<b>') && !html.includes('<i>') && !html.includes('<g>'))
})

const session = (over: Partial<Session>): Session => ({
  workspaceId: 'ws1',
  workspace: 'web',
  branch: 'feat/login',
  agent: 'claude',
  terminalId: 'term_1',
  chatId: null,
  sessionId: null,
  state: 'working',
  at: 0,
  ...over
})

const panel = (over: Partial<AgentPanel>): AgentPanel => ({
  workspaces: [
    { id: 'ws1', name: 'web', branch: 'feat/login' },
    { id: 'ws2', name: 'api', branch: 'main' }
  ],
  workspaceId: 'ws1',
  agent: 'omp',
  surface: 'cli',
  starting: false,
  recent: null,
  menu: null,
  running: null,
  sending: false,
  note: null,
  copied: null,
  ...over
})

test('the newest session shows as a chip that opens it, inside the row title and on cards', () => {
  const t = todo({ id: 'a', sessions: [session({}), session({ terminalId: 'term_0', state: 'done' })] })
  const row = listHtml([t], 'active', '', 'any', {})
  assert.deepEqual(actions(row), ['toggle', 'open', 'session-open', 'cycle'])
  assert.match(row, /<span class="title-text">x<\/span><span class="session-chip" data-action="session-open" data-id="a" data-key="term_1"/)
  assert.match(row, /<span class="agent-dot is-working"[^>]*><\/span><span class="session-agent">Claude<\/span><span class="session-where">· web<\/span>/)
  assert.match(row, /title="Claude: Working in web · feat\/login\. Click to open\."/)
  const card = boardHtml([t], '', 'any', {})
  assert.match(card, /<div class="card-foot"><button class="session-chip" type="button" data-action="session-open" data-id="a" data-key="term_1"/)
  assert.match(listHtml([todo({ sessions: [session({ state: null, terminalId: null, sessionId: 's9', agent: null })] })], 'active', '', 'any', {}), /data-key="s9"[^>]*><span class="agent-dot is-idle"[^>]*><\/span><span class="session-agent">Agent</)
  assert.ok(!boardHtml([todo({})], '', 'any', {}).includes('card-foot'), 'no sessions, no chip')
})

test('details: the Agent section lists sessions with Open and unlink, then Start and Link menus', () => {
  const t = todo({ id: 'a', sessions: [session({ at: 0 }), session({ terminalId: null, sessionId: 's2', state: 'waiting', agent: 'codex', branch: null })] })
  assert.match(detailsHtml(t, 'panel'), /<span class="prop-name">Agent<\/span><div class="prop-value agent-edit" id="d-agent"><\/div>/)
  const html = detailsAgentHtml(t, panel({}), 5 * 60_000)
  assert.deepEqual(actions(html), ['session-open', 'session-unlink', 'session-open', 'session-unlink', 'menu', 'menu', 'menu', 'session-start', 'menu', 'menu', 'copy-handoff'])
  assert.match(html, /agent-dot is-working.*Claude<\/span><span class="session-state">Working<\/span><\/span><span class="session-sub">web · feat\/login · 5m ago</)
  assert.match(html, /agent-dot is-waiting.*Codex<\/span><span class="session-state">Waiting for you<\/span><\/span><span class="session-sub">web · 5m ago</)
  assert.match(html, /data-action="session-unlink" data-id="a" data-key="s2"/)
  assert.match(html, /class="menu agent-pick" data-menu="agent">.*<span class="menu-button-label">omp<\/span>/)
  assert.match(html, /class="menu surface-pick" data-menu="surface">.*<span class="menu-button-label">CLI<\/span>/)
  assert.match(html, /class="menu workspace-pick" data-menu="workspace">.*<span class="menu-button-label">web<\/span>/)
  assert.match(html, /data-action="session-start" data-id="a">.*Start<\/button>/)
  assert.match(html, /class="menu link-pick" data-menu="link-session">.*Link a past session/)
  assert.ok(!html.includes('menu-list'), 'menus closed')
  assert.ok(!/<select|<datalist/.test(html), 'no native controls')

  const workspaceMenu = detailsAgentHtml(t, panel({ menu: { name: 'workspace', active: 1 } }), 0)
  assert.deepEqual(picks(workspaceMenu), ['workspace:ws1', 'workspace:ws2'])
  assert.deepEqual(selectedPicks(workspaceMenu), ['ws1'])
  assert.match(workspaceMenu, /<span class="menu-label">api<\/span><span class="menu-hint">main<\/span>/)
  const surfaceMenu = detailsAgentHtml(t, panel({ menu: { name: 'surface', active: 0 } }), 0)
  assert.deepEqual(picks(surfaceMenu), ['surface:cli', 'surface:chat'])
  assert.deepEqual(selectedPicks(surfaceMenu), ['cli'])
  assert.match(surfaceMenu, /<span class="menu-label">Chat<\/span><span class="menu-hint">Orca Chat UI<\/span>/)
  assert.match(detailsAgentHtml(t, panel({ surface: 'chat' }), 0), /class="menu surface-pick" data-menu="surface">.*<span class="menu-button-label">Chat<\/span>/)
  assert.deepEqual(picks(detailsAgentHtml(t, panel({ menu: { name: 'agent', active: 0 } }), 0)), ['agent:omp', 'agent:claude', 'agent:codex', 'agent:opencode', 'agent:cursor'])

  const recent = [
    { sessionId: 's2', agent: 'codex', title: 'Already linked', updatedAt: 0, running: false },
    { sessionId: 's3', agent: 'claude', title: 'Fix the login form', updatedAt: 0, running: false },
    { sessionId: 's4', agent: 'omp', title: ' ', updatedAt: 0, running: true }
  ]
  const linkMenu = detailsAgentHtml(t, panel({ recent, menu: { name: 'link-session', active: -1 } }), 2 * 3_600_000)
  assert.deepEqual(picks(linkMenu), ['link-session:s3', 'link-session:s4'], 'linked ones left out')
  assert.match(linkMenu, /Fix the login form<\/span><span class="menu-hint">Claude · 2h ago<\/span>/)
  assert.match(linkMenu, /Untitled session<\/span><span class="menu-hint">omp · running<\/span>/)
  assert.match(detailsAgentHtml(t, panel({ menu: { name: 'link-session', active: -1 } }), 0), /<div class="menu-empty">Loading…<\/div>/)
  assert.match(detailsAgentHtml(t, panel({ recent: [], menu: { name: 'link-session', active: -1 } }), 0), /<div class="menu-empty">No past sessions here<\/div>/)
})

test('details: Start waits for a workspace and is disabled while starting; no sessions is a quiet line', () => {
  const t = todo({ id: 'a' })
  assert.match(detailsAgentHtml(t, panel({}), 0), /<p class="agent-empty">No agent on this yet\.<\/p>/)
  assert.match(detailsAgentHtml(t, panel({ starting: true }), 0), /data-action="session-start" data-id="a" disabled>.*Starting…/)
  const loading = detailsAgentHtml(t, panel({ workspaces: null, workspaceId: null }), 0)
  assert.match(loading, /data-menu="workspace">.*<span class="menu-button-label">Loading…<\/span>/)
  assert.match(loading, /data-action="session-start" data-id="a" disabled>/)
  assert.match(detailsAgentHtml(t, panel({ workspaces: [], workspaceId: null }), 0), /<span class="menu-button-label">No workspace<\/span>/)
})

test('details: Send to session lists running agents with their state and place; Copy for agent copies', () => {
  const t = todo({ id: 'a' })
  const running: RunningAgent[] = [
    { terminalId: 'term_1', agent: 'claude', title: 'Claude', state: 'working', workspace: 'web', branch: 'feat/login' },
    { terminalId: 'term_2', agent: 'codex', title: null, state: 'waiting', workspace: 'api', branch: 'api' }
  ]
  const closed = detailsAgentHtml(t, panel({}), 0)
  assert.match(closed, /<div class="agent-handoff"><div class="menu send-pick" data-menu="send-session">.*Send to session<\/span>/)
  assert.match(closed, /<button class="text-btn copy-handoff copy-btn" type="button" data-action="copy-handoff"[^>]*><span class="copy-idle"><svg[^>]*>.*<\/svg>Copy for agent<\/span>/)
  assert.ok(!closed.includes('send-note'), 'nothing said yet')

  const open = detailsAgentHtml(t, panel({ running, menu: { name: 'send-session', active: -1 } }), 0)
  assert.deepEqual(picks(open), ['send-session:term_1', 'send-session:term_2'])
  assert.match(open, /<span class="agent-dot is-working"><\/span><\/span><span class="menu-label">Claude<\/span><span class="menu-hint">web · feat\/login<\/span>/)
  assert.match(open, /<span class="agent-dot is-waiting"><\/span><\/span><span class="menu-label">Codex<\/span><span class="menu-hint">api<\/span>/)
  assert.match(detailsAgentHtml(t, panel({ running: [], menu: { name: 'send-session', active: -1 } }), 0), /<div class="menu-empty">No agents or chats running<\/div>/)
  assert.match(detailsAgentHtml(t, panel({ menu: { name: 'send-session', active: -1 } }), 0), /<div class="menu-empty">Loading…<\/div>/)
  assert.match(detailsAgentHtml(t, panel({ sending: true }), 0), /Sending…<\/span>/)

  assert.match(detailsAgentHtml(t, panel({ note: { text: 'Sent to Claude', error: false, leaving: false } }), 0), /<p class="send-note" role="status">Sent to Claude<\/p>$/)
  assert.match(detailsAgentHtml(t, panel({ note: { text: '<b>no</b>', error: true, leaving: true } }), 0), /<p class="send-note is-error is-leaving" role="status">&lt;b&gt;no/)
  assert.match(detailsAgentHtml(t, panel({ copied: 'ok' }), 0), /class="text-btn copy-handoff copy-btn is-copied"[^>]*>.*<span class="copy-done" aria-hidden="true"><svg[^>]*>.*<\/svg>Copied<\/span>/)
  assert.match(detailsAgentHtml(t, panel({ copied: 'failed' }), 0), /copy-btn is-failed"[^>]*>.*Copy failed<\/span>/)
  assert.deepEqual(runningItems([]), [])
})

test('refs: muted on rows and cards, a copy chip in the details', () => {
  const t = todo({ id: 'a', ref: 'WEB-12', title: 'Fix login' })
  assert.match(listHtml([t], 'active', '', 'any', {}), /<\/button><span class="row-ref">WEB-12<\/span>\n  <button class="prio"/)
  assert.match(boardHtml([t], '', 'any', {}), /<p class="card-title"><span>Fix login<\/span><\/p><span class="card-ref">WEB-12<\/span><\/div>/)
  assert.ok(!listHtml([todo({})], 'active', '', 'any', {}).includes('row-ref'), 'no ref yet, nothing shown')
  assert.match(detailsHtml(t, 'panel'), /<div class="d-nav"><button class="back"[^]*<\/button><span id="d-ref" class="d-ref"><\/span><\/div>/)
  assert.match(refChipHtml('WEB-12', null), /^<button class="ref-chip copy-btn" type="button" data-action="copy-ref" title="Copy WEB-12" aria-label="Copy WEB-12"><span class="copy-idle">WEB-12<\/span><span class="copy-done" aria-hidden="true">/)
  assert.match(refChipHtml('WEB-12', 'ok'), /class="ref-chip copy-btn is-copied"/)
  assert.equal(refChipHtml('', null), '')
})

test('the header shows Refresh only when a project is connected, turning while it reads', () => {
  assert.ok(!headerHtml([], 'light', false).includes('data-action="refresh"'))
  assert.match(headerHtml([], 'light', false, '<h1>x</h1>', 'list', 'idle'), /<div class="head-actions">\n  <button class="icon-btn refresh" type="button" data-action="refresh" aria-label="Reload from files"/)
  assert.match(headerHtml([], 'light', false, '<h1>x</h1>', null, 'busy'), /class="icon-btn refresh is-busy"[^>]*aria-busy="true"/)
  const linked = { name: 'Web', color: 'teal' as const, repo: 'acme/web', folder: null, createdAt: 0 }
  assert.equal(refreshOf([linked], false), 'off', 'a repo alone is not connected')
  assert.equal(refreshOf([linked, { ...linked, name: 'Docs', folder: 'agent/todos' }], false), 'idle')
  assert.equal(refreshOf([{ ...linked, folder: 'agent/todos' }], true), 'busy')
})

test('the focus menu lists workspaces with linked to-dos and names the focused one', () => {
  const list = [
    todo({ sessions: [session({ workspaceId: 'ws2', workspace: 'api' })] }),
    todo({ sessions: [session({})], project: 'Nova' })
  ]
  const items = scopeItems(list, 'all')
  assert.deepEqual(
    items.slice(-3, -1).map((i) => [i.value, i.label, i.group, i.hint]),
    [
      ['workspace:ws2', 'api', 'Workspaces', '1'],
      ['workspace:ws1', 'web', 'Workspaces', '1']
    ]
  )
  assert.match(items.at(-2)?.mark ?? '', /^<svg/, 'a workspace icon')
  const open = scopePickerHtml(list, 'workspace:ws1', true, -1)
  assert.match(open, /<span class="menu-button-label">web<\/span>/)
  assert.match(open, /<div class="menu-group" role="presentation">Workspaces<\/div>.*data-value="workspace:ws2".*data-value="workspace:ws1"/s)
  assert.deepEqual(selectedPicks(open), ['workspace:ws1'])
  assert.match(scopePickerHtml([], 'workspace:gone'), /menu-button-label">Workspace</, 'a focused workspace stays listed')
})

test('the header’s ? opens the Guide and its gear Settings, each lit while its page is open', () => {
  assert.match(headerHtml([], 'light', false), /data-action="theme"[^>]*>.*<\/button>\n  <button class="icon-btn folder-btn" type="button" data-action="connect" aria-label="Connect a folder" title="Connect a folder"><svg.*<\/button>\n  <button class="icon-btn guide-btn" type="button" data-action="guide" aria-label="Guide" title="Guide"><svg.*<\/button>\n  <button class="icon-btn" type="button" data-action="settings" aria-label="Settings"/)
  assert.match(headerHtml([], 'light', false, '<h1>x</h1>', null, 'off', 'connect'), /class="icon-btn folder-btn is-on" type="button" data-action="connect"/)
  assert.match(headerHtml([], 'light', false, '<h1>x</h1>', null, 'off', 'settings'), /class="icon-btn is-on" type="button" data-action="settings"/)
  const guide = headerHtml([], 'light', false, '<h1>x</h1>', null, 'off', 'guide')
  assert.match(guide, /class="icon-btn guide-btn is-on" type="button" data-action="guide"/)
  assert.match(guide, /class="icon-btn" type="button" data-action="settings"/)
})

test('settings: one row each with a hint and its control; a page goes back to the list or to Settings', () => {
  const html = settingsHtml({ notes: false, projects: 3 }, pageNavHtml('panel', null))
  assert.deepEqual(actions(html), ['close', 'set-notes', 'set-subs', 'set-subs', 'set-theme', 'set-theme', 'open-projects', 'guide'])
  assert.match(html, /id="s-theme">Theme<\/span><span class="setting-hint">Light or dark for this panel\.<\/span>/)
  assert.match(html, /aria-checked="true" data-action="set-theme" data-value="auto">Match Orca<.*aria-checked="false" data-action="set-theme" data-value="light">Light</s)
  const light = settingsHtml({ notes: false, projects: 0, appearance: 'light' }, '')
  assert.match(light, /aria-checked="false" data-action="set-theme" data-value="auto">.*aria-checked="true" data-action="set-theme" data-value="light">/s)
  assert.match(html, /Notes pane<\/span><span class="setting-hint">[^<]+<\/span><\/span>\n    <button class="switch"[^>]*role="switch" aria-checked="false"/)
  assert.ok(!html.includes('Storage'), 'no Storage setting')
  assert.match(html, /Names, colours, repos and folders\./)
  assert.match(html, /<span class="setting-value">3<svg/)
  assert.match(pageNavHtml('panel', 'Settings'), /data-action="page-back"[^>]*><svg[^>]*>.*<\/svg>Settings<\/button><\/div>$/)
  assert.match(pageNavHtml('panel', 'Projects'), /title="Back to Projects \(Esc\)"><svg[^>]*>.*<\/svg>Projects<\/button>/)
  assert.deepEqual(actions(pageNavHtml('board', 'Settings')), ['page-back', 'close'])
  assert.deepEqual(actions(pageNavHtml('board', null)), ['close'])
})

test('manage projects: a row each with its mark, repo or a dash, open count and ⋯ menu; inline rename, palette and delete', () => {
  const web = { name: 'Web', color: 'teal' as const, repo: 'acme/web', folder: null, createdAt: 0, open: 2, total: 3, sync: null }
  const docs = { name: 'Docs', color: 'pink' as const, repo: null, folder: null, createdAt: 0, open: 0, total: 0, sync: null }
  const view = { projects: [docs, web], menu: null, renaming: null, palette: null, confirming: null }
  const rows = projectRowsHtml(view)
  assert.match(rows, /<div class="proj-row"><span class="project" data-color="pink">.*<span class="proj-name">Docs<\/span><span class="proj-repo is-none">—<\/span><span class="proj-n"[^>]*>0<\/span><div class="menu proj-more" data-menu="proj:Docs">/)
  assert.match(rows, /<span class="proj-repo"[^>]*>acme\/web<\/span><span class="proj-n" title="2 open">2</)
  assert.ok(!rows.includes('menu-list'))
  assert.match(projectRowsHtml({ ...view, projects: [] }), /No projects yet/)

  const menu = projectRowsHtml({ ...view, menu: { name: 'proj:Web', active: 0, items: projectActions(web), current: '' } })
  assert.deepEqual(picks(menu), ['proj:Web:rename', 'proj:Web:color', 'proj:Web:repo', 'proj:Web:folder', 'proj:Web:delete'])
  assert.match(menu, /<span class="menu-label">Folder<\/span><span class="menu-hint">In Kanso<\/span>/)
  assert.match(projectActions({ ...web, folder: 'agent/todos' }).find((i) => i.value === 'folder')?.hint ?? '', /^agent\/todos$/)
  assert.deepEqual(projectActions({ ...web, folder: 'agent/todos' }).map((i) => i.value), ['rename', 'color', 'repo', 'folder', 'disconnect', 'delete'], 'a connected project can disconnect')
  assert.match(projectsPageHtml(''), /<h1 class="page-title">Projects<\/h1><button class="text-btn page-action" type="button" data-action="connect"><svg[^>]*>.*<\/svg>Connect folder<\/button>/)
  assert.match(menu, /<div class="menu-sep" role="separator"><\/div><button class="menu-item is-danger"/)
  assert.match(menu, /<span class="menu-label">Repository<\/span><span class="menu-hint">acme\/web<\/span>/)

  const items = repoItems(docs, ['acme/api', 'acme/web'], [docs, web])
  assert.deepEqual(items.map((i) => [i.value, i.hint]), [['repo:', undefined], ['repo:acme/api', undefined], ['repo:acme/web', 'Web']])
  assert.deepEqual(repoItems(web, null, [web]).map((i) => i.value), ['repo:', 'repo:acme/web'], 'its own repo while loading')

  assert.match(projectRowsHtml({ ...view, renaming: 'web' }), /<input id="p-rename" class="proj-input" value="Web" data-tag="Web"/)
  assert.match(projectRowsHtml({ ...view, palette: 'web' }), /<div class="proj-row is-picking">.*<\/div><div class="palette"[^>]*><button class="swatch"[^>]*data-action="project-color" data-tag="Web"/s)
  const confirm = projectRowsHtml({ ...view, confirming: 'web' })
  assert.match(confirm, /Delete Web\? Its 3 to-dos move to No project\./)
  assert.deepEqual(actions(confirm).slice(-2), ['project-delete-cancel', 'project-delete'])
  assert.match(projectRowsHtml({ ...view, confirming: 'docs' }), /Delete Docs\?<\/span>/)

  assert.match(newProjectHtml(null), /data-action="project-new">.*New project<\/button>/)
  assert.match(newProjectHtml('green'), /<span class="project" data-color="green">.*<input id="p-new"[^>]*placeholder="Project name"/)
})

const suggestion = (path: string, files: number, todos: number, convert = 0) => ({ path, files, todos, kanso: 0, convert })
const sync = (state: 'ok' | 'no-repo' | 'no-folder', problems: { file: string; error: string }[] = []) => ({ state, files: 9, problems, at: 0 })

test('folder hints: what a suggested folder holds', () => {
  assert.equal(folderHint(suggestion('a', 12, 12)), '12 to-dos')
  assert.equal(folderHint(suggestion('a', 1, 1)), '1 to-do')
  assert.equal(folderHint(suggestion('a', 8, 5, 3)), '8 files · 3 need converting')
  assert.equal(folderHint(suggestion('a', 2, 1, 1)), '2 files · 1 needs converting')
  assert.equal(folderHint(suggestion('a', 0, 0)), 'Empty — new folder')
})

test('connect: the page opens on the given project, else the focused one; repo and folder prefill from it', () => {
  const web = { name: 'Web', color: 'teal' as const, repo: null, folder: null, createdAt: 0 }
  const api = { ...web, name: 'Api', repo: '/r/api', folder: 'agent/todos' }
  assert.equal(connectProjectFor([web, api], 'web', 'project:Api')?.name, 'Web', 'the one it was opened for')
  assert.equal(connectProjectFor([web, api], null, 'project:api')?.name, 'Api', 'else the focused one')
  assert.equal(connectProjectFor([web, api], null, 'all'), null)
  assert.equal(connectProjectFor([web], 'gone', 'all'), null)

  assert.equal(connectRepoFor(api, ['/r/web']), '/r/api', 'its linked repo')
  assert.equal(connectRepoFor(web, ['/r/api', '/r/Web']), '/r/Web', 'else the one named like it')
  assert.equal(connectRepoFor(web, ['/r/api']), null)
  assert.equal(connectRepoFor(null, ['/r/web']), null)

  const found = [suggestion('notes', 3, 0, 3), suggestion('todos', 12, 12)]
  assert.equal(connectFolderFor(api, '/r/api', null), 'agent/todos', 'its own folder, even while scanning')
  assert.equal(connectFolderFor(api, '/r/other', found), 'todos', 'another repo: the first with to-dos')
  assert.equal(connectFolderFor(web, '/r/web', null), null, 'scanning')
  assert.equal(connectFolderFor(web, '/r/web', [suggestion('notes', 3, 0, 3)]), '.kanso/todos', 'none with to-dos: the default')
})

test('connect: menu items for projects, repos, folders and agents', () => {
  const web = { name: 'Web', color: 'teal' as const, repo: '/r/web', folder: null, createdAt: 0 }
  const docs = { ...web, name: 'Docs', repo: '/r/web', folder: 'docs/todos' }
  assert.deepEqual(connectProjectItems([web, docs]).map((i) => [i.value, i.label]), [['Web', 'Web'], ['Docs', 'Docs'], ['+new', 'New project…']])
  assert.deepEqual(connectRepoItems(['/r/web', '/r/api', '/r/web'], docs, [web, docs]).map((i) => [i.value, i.label, i.hint]), [['/r/web', 'web', 'Web'], ['/r/api', 'api', undefined]])

  const items = connectFolderItems([suggestion('agent/todos', 12, 12), suggestion('notes', 8, 5, 3), suggestion('docs/todos', 2, 2)], 'tasks', web, '/r/web', [web, docs])
  assert.deepEqual(items.map((i) => [i.value, i.hint]), [
    ['tasks', 'Empty — new folder'],
    ['agent/todos', '12 to-dos'],
    ['notes', '8 files · 3 need converting'],
    ['docs/todos', 'Docs'],
    ['+other', undefined]
  ])
  assert.equal(items.at(-1)?.label, 'Other folder…')
  assert.deepEqual(connectFolderItems(null, null, web, '/r/web', [web]), [], 'nothing while scanning')
  assert.equal(connectFolderItems([suggestion('docs/todos', 2, 2)], null, docs, '/r/web', [docs])[0].hint, 'Connected')

  const agents = connectAgentItems([{ terminalId: 't1', agent: 'claude', title: null, state: 'waiting', workspace: 'web', branch: null }])
  assert.deepEqual(agents.map((i) => i.value), ['t1', '+copy'])
  assert.equal(agents[1].label, 'Copy prompt')
})

const connectView = (over: Partial<ConnectView> = {}): ConnectView => {
  const web = { name: 'Web', color: 'teal' as const, repo: '/r/web', folder: null, createdAt: 0 }
  return {
    projects: [web],
    project: { ...web, open: 0, total: 0, sync: null },
    naming: false,
    repo: '/r/web',
    repos: ['/r/web'],
    folder: 'agent/todos',
    suggestions: [suggestion('agent/todos', 12, 12)],
    otherField: false,
    menu: null,
    running: null,
    busy: null,
    result: null,
    convert: null,
    note: null,
    ...over
  }
}

test('connect page: a line on how it works, three prefilled rows with hints, Connect and Let an agent set it up', () => {
  const html = connectPageHtml(connectView(), '<nav></nav>')
  assert.match(html, /<h1 class="page-title">Connect a folder<\/h1>/)
  assert.match(html, /Each <code>\.md<\/code> file in the folder is one to-do; Todo Kanso keeps them in sync\. <button class="link-btn" type="button" data-action="guide-files">How it works<\/button>/)
  assert.deepEqual([...html.matchAll(/<span class="setting-name">([^<]+)<\/span>/g)].map((m) => m[1]), ['Project', 'Repo', 'Folder'])
  assert.deepEqual([...html.matchAll(/data-menu="(connect-[a-z]+)"><button class="menu-button"[^>]*><span class="menu-button-label">([^<]*)</g)].map((m) => `${m[1]}=${m[2]}`), [
    'connect-project=Web',
    'connect-repo=web',
    'connect-folder=agent/todos',
    'connect-agent='
  ])
  assert.match(html, /<span class="setting-name">Folder<\/span><span class="setting-hint">12 to-dos<\/span>/)
  assert.match(html, /<button class="start-btn connect-go" type="button" data-action="connect-go">Connect<\/button>/)
  assert.match(html, /Let an agent set it up<\/span>/)
  assert.ok(!html.includes('<select'), 'custom menus only')

  const scanning = connectPageHtml(connectView({ folder: null, suggestions: null }), '')
  assert.match(scanning, /<span class="setting-hint">Scanning…<\/span>/)
  assert.match(scanning, /menu-button-label">Scanning…</)
  assert.match(scanning, /data-action="connect-go" disabled>/, 'nothing to connect yet')
  assert.match(connectPageHtml(connectView({ folder: '.kanso/todos', suggestions: [] }), ''), /setting-hint">Empty — new folder</)
  assert.match(connectPageHtml(connectView({ repo: '/r/api' }), ''), /setting-hint">Links it to Web\.</)
  assert.match(connectPageHtml(connectView({ busy: 'connect' }), ''), /data-action="connect-go" disabled>Connecting…</)
  assert.match(connectPageHtml(connectView({ naming: true }), ''), /<input id="c-new"[^>]*placeholder="Project name"/)
  assert.match(connectPageHtml(connectView({ otherField: true }), ''), /<input id="c-folder"[^>]*value="agent\/todos"/)
  assert.match(connectPageHtml(connectView({ project: null, folder: null, repo: null, suggestions: null }), ''), /menu-button-label">Choose<.*setting-hint">Inside the repo\.</s)
})

test('header: the folder and Guide buttons always render; Open large and the theme toggle are the ones marked to give way', () => {
  const html = headerHtml([], 'light', false, '<h1>x</h1>', 'list', 'idle', null, true)
  assert.match(html, /class="icon-btn folder-btn" type="button" data-action="connect"/)
  assert.match(html, /class="icon-btn guide-btn" type="button" data-action="guide"/)
  assert.match(html, /class="icon-btn expand-btn" type="button" data-action="expand"/)
  assert.match(html, /class="icon-btn theme-btn" type="button" data-action="theme"/)
})

test('connect page: the project’s own folder reads Connected; no project means Choose a project and no Connect', () => {
  const web = { name: 'Web', color: 'teal' as const, repo: '/r/web', folder: 'agent/todos', createdAt: 0, open: 0, total: 0, sync: null }
  assert.match(connectPageHtml(connectView({ project: web }), ''), /<span class="setting-name">Folder<\/span><span class="setting-hint">Connected<\/span>/)
  const none = connectPageHtml(connectView({ project: null }), '')
  assert.match(none, /data-menu="connect-project"><button[^>]*><span class="menu-button-label">Choose a project</)
  assert.match(none, /data-action="connect-go" disabled>/)
})

test('connect page: after Connect, what it read, the files to convert and Done', () => {
  const read = { added: 10, updated: 2, removed: 0, errors: [{ file: 'agent/todos/plan.md', error: 'no title' }, { file: 'agent/todos/x.md', error: 'no title' }, { file: 'agent/todos/y.md', error: 'no title' }] }
  assert.equal(connectResultLine(read, 0), 'Read 12 to-dos · 3 files need converting')
  assert.equal(connectResultLine({ added: 0, updated: 0, removed: 0, errors: [] }, 5), 'Connected · wrote 5 to-dos')
  assert.equal(connectResultLine({ added: 1, updated: 0, removed: 0, errors: [{ file: 'a.md', error: 'x' }] }, 0), 'Read 1 to-do · 1 file needs converting')
  const web = { name: 'Web', color: 'teal' as const, repo: '/r/web', folder: 'agent/todos', createdAt: 0, open: 12, total: 12, sync: sync('ok', read.errors) }
  const html = connectPageHtml(connectView({ project: web, result: { read, written: 0 }, convert: { open: true, running: [], active: null, sending: false, copied: null, note: null } }), '')
  assert.match(html, /<p class="connect-result" role="status">Read 12 to-dos · 3 files need converting<\/p>/)
  assert.ok(!html.includes('project-problems'), 'no toggle repeating the result line')
  assert.match(html, /<p class="connect-result"[^>]*>[^<]*<\/p><div class="connect-status"><div class="proj-status is-open"><ul class="convert-files"><li class="convert-file"><span class="convert-name" title="agent\/todos\/plan\.md">/, 'the files, listed under the result line')
  assert.match(html, /<button class="start-btn" type="button" data-action="connect-done">Done<\/button>/)
  const fewer = connectPageHtml(connectView({ project: { ...web, sync: sync('ok', []) }, result: { read, written: 0 }, convert: { open: true, running: [], active: null, sending: false, copied: null, note: null } }), '')
  assert.equal([...fewer.matchAll(/class="convert-file"/g)].length, 3, 'counts come from the connect result, not the stored status')
  assert.ok(!html.includes('connect-go'), 'the rows give way to the result')
})

test('details: a File row with Open for a connected to-do only', () => {
  const t = todo({ id: 'a', project: 'Web', ref: 'WEB-1' })
  const web = { name: 'Web', color: 'teal' as const, repo: '/r/web', folder: 'agent/todos', createdAt: 0 }
  const html = detailsFileHtml(t, web, '/Users/sam/acme/web/agent/todos/fix-login.md')
  assert.match(html, /<span class="file-path" title="agent\/todos\/fix-login\.md"><bdi>agent\/todos\/fix-login\.md<\/bdi><\/span>/)
  assert.match(html, /data-action="file-open" data-id="a">Open<\/button>/)
  assert.equal(detailsFileHtml(t, { ...web, folder: null }, '/x/fix-login.md'), '', 'kept only in Kanso')
  assert.equal(detailsFileHtml(t, undefined, null), '', 'no project')
  assert.equal(detailsFileHtml(t, web, null), '', 'no file yet')
  assert.match(detailsHtml(t, 'panel'), /<div class="prop" id="d-file-row" hidden><span class="prop-name">File<\/span>/)
})

test('manage projects: a connected row shows its folder and a status line', () => {
  const web = { name: 'Web', color: 'teal' as const, repo: '/r/web', folder: 'agent/todos', createdAt: 0, open: 2, total: 5, sync: sync('ok') }
  const view = { projects: [web], menu: null, renaming: null, palette: null, confirming: null }
  const rows = projectRowsHtml(view)
  assert.match(rows, /<span class="proj-repo" title="web\/agent\/todos">agent\/todos<\/span>/)
  assert.ok(!rows.includes('proj-status'), 'nothing to say, no line')
  assert.match(projectRowsHtml({ ...view, projects: [{ ...web, sync: sync('no-folder') }] }), /<div class="proj-status">Folder not found · <button[^>]*data-action="project-reconnect" data-tag="Web">Reconnect<\/button><\/div>/)
  assert.match(projectRowsHtml({ ...view, projects: [{ ...web, sync: sync('no-repo') }] }), /<div class="proj-status">web is not open in Orca<\/div>/)
  assert.equal(projectStatusHtml({ ...web, folder: null, sync: sync('no-folder') }, null), '', 'only connected projects')
})

test('convert with agent: files to convert open into the list with Send to agent and Copy brief; gone with no problems', () => {
  const problems = [
    { file: 'agent/todos/plan.md', error: 'no title' },
    { file: 'agent/todos/list.md', error: 'status: maybe is not a status' }
  ]
  const web = { name: 'Web', color: 'teal' as const, repo: '/r/web', folder: 'agent/todos', createdAt: 0, open: 0, total: 0, sync: sync('ok', problems) }
  const convert = { open: true, running: [], active: null, sending: false, copied: null, note: null }
  const closed = projectStatusHtml(web, null)
  assert.match(closed, /<button class="link-btn proj-problems" type="button" data-action="project-problems" data-tag="Web" aria-expanded="false">2 files need converting<\/button>/)
  assert.ok(!closed.includes('convert-files'))
  assert.match(projectStatusHtml({ ...web, sync: sync('ok', problems.slice(0, 1)) }, null), />1 file needs converting</)

  const open = projectStatusHtml(web, convert)
  assert.match(open, /aria-expanded="true"/)
  const files = [...open.matchAll(/<span class="convert-name"[^>]*>([^<]+)<\/span><span class="convert-error"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]])
  assert.deepEqual(files, problems.map((p) => [p.file, p.error]))
  assert.match(open, new RegExp(`data-menu="${CONVERT_MENU}"[^]*Send to agent`))
  assert.match(open, /data-action="copy-convert"[^]*Copy brief/)
  assert.ok(!open.includes('menu-list'), 'Send menu closed')

  const agents: RunningAgent[] = [{ terminalId: 't1', agent: 'claude', title: null, state: 'waiting', workspace: 'web', branch: null }]
  const menu = projectStatusHtml(web, { ...convert, running: agents, active: 0 })
  assert.match(menu, new RegExp(`data-menu="${CONVERT_MENU}" data-value="t1"`))
  assert.match(projectStatusHtml(web, { ...convert, running: null, active: -1 }), /<div class="menu-empty">Loading…<\/div>/)
  assert.match(projectStatusHtml(web, { ...convert, sending: true }), /Sending…/)
  assert.match(projectStatusHtml(web, { ...convert, copied: 'ok' }), /copy-handoff copy-btn is-copied/)

  assert.equal(projectStatusHtml({ ...web, sync: sync('ok') }, convert), '', 'no problems, no line')
  const rows = projectRowsHtml({ projects: [web], menu: null, renaming: null, palette: null, confirming: null, problems: 'web', convert })
  assert.match(rows, /<\/div><div class="proj-status is-open">/)
})

test('sub-issue chip, parent label, details section and parent property', () => {
  assert.equal(subChipHtml({ done: 0, total: 0 }), '')
  assert.match(subChipHtml({ done: 2, total: 4 }), /^<span class="sub-chip" title="2 of 4 sub-issues done"><svg[^]*<\/svg>2\/4<\/span>$/)
  assert.ok(!subChipHtml({ done: 2, total: 4 }).includes('M2.6 6.3'), 'its mark is not the checklist tick')
  assert.match(subChipHtml({ done: 3, total: 3 }), /class="sub-chip is-complete"/)

  const parent = todo({ id: 'p', ref: 'WEB-12', title: 'Ship <dark> mode' })
  const a = todo({ id: 'a', ref: 'WEB-15', title: 'Tokens', parentId: 'p', status: 'done' })
  const b = todo({ id: 'b', ref: 'WEB-16', title: 'Toggle', parentId: 'p' })
  assert.equal(parentLabelHtml(null), '')
  assert.equal(parentLabelHtml(parent), '<span class="parent-label" title="Sub-issue of Ship &lt;dark&gt; mode">↳ WEB-12</span>')

  const all = [parent, a, b]
  const list = listHtml(all, 'all', '', 'any', {})
  assert.match(list, /data-drag-id="p">[^]*?<\/button><span class="row-kin" data-action="open" data-id="p"><span class="sub-chip"[^>]*>[^]*?1\/2<\/span><\/span>/, 'parent row shows its chip')
  assert.match(list, /data-drag-id="b">.*↳ WEB-12/s, 'child row names its parent')
  assert.ok(!(list.split('data-drag-id="a"')[1] ?? '').split('data-drag-id')[0].includes('sub-chip'), 'a child has no chip')
  assert.match(boardHtml(all, '', 'any', {}), /data-drag-id="b"[^]*?<div class="card-meta"><span class="parent-label"/)

  assert.equal(subIssuesHtml(parent, []), '')
  const section = subIssuesHtml(parent, [a, b])
  assert.match(section, /Sub-issues<span class="n">1\/2<\/span><\/h2>/)
  assert.match(section, /<div class="sub-row is-done"><button class="status-icon"[^>]*data-action="toggle" data-id="a">/)
  assert.match(section, /data-action="open" data-id="b"[^>]*><span class="title-text">Toggle<\/span><\/button><span class="row-ref">WEB-16<\/span>/)
  assert.match(subIssuesHtml(parent, [a]), /<span class="subs-done">All sub-issues done<\/span>/)
  assert.ok(!/All sub-issues done/.test(subIssuesHtml({ ...parent, status: 'done' }, [a])), 'not once the parent is done too')

  const link = parentLinkHtml(parent)
  assert.match(link, /data-action="open" data-id="p"[^>]*><span class="parent-ref">WEB-12<\/span><span class="parent-title">Ship &lt;dark&gt; mode<\/span>/)
  assert.match(link, /data-action="parent-detach"/)

  const plain = todo({ id: 'c', ref: 'WEB-20', title: 'Docs' })
  const lone = todo({ id: 'd', ref: 'API-3', title: 'Dark API' })
  const shipped = todo({ id: 'e', ref: 'API-4', title: 'Shipped', status: 'done' })
  const items = parentItems([...all, plain, lone, shipped], plain, '')
  assert.deepEqual(items.map((i) => i.value), ['p', 'd'], 'open ones only, no sub-issues, never itself')
  assert.deepEqual(parentItems([...all, plain, lone], plain, 'api').map((i) => i.value), ['d'], 'matches the address')
  assert.deepEqual(parentItems([...all, plain, lone], parent, ''), [], 'a parent cannot become a sub-issue')
  assert.equal(canNest(all, 'b', 'p'), false, 'already its sub-issue')
  assert.equal(canNest([...all, plain], 'c', 'b'), false, 'one level deep')
  assert.equal(canNest([...all, plain], 'c', 'p'), true)

  const md = markdownViewHtml('description', '- [ ] one\n- [x] two', true)
  assert.match(md, /data-action="promote-item" data-field="description" data-index="0"[^]*data-action="promote-item" data-field="description" data-index="1"/)
  assert.ok(!/promote-item/.test(markdownViewHtml('description', '- [ ] one')), 'no promote buttons unless asked')
})

test('nested list: sub-issues sit under their parent', () => {
  const parent = todo({ id: 'p', ref: 'WEB-1', title: 'Parent', status: 'doing' })
  const kid = todo({ id: 'k', ref: 'WEB-2', title: 'Kid', status: 'ready', parentId: 'p' })
  const other = todo({ id: 'o', title: 'Other', status: 'ready' })
  const flat = listHtml([parent, kid, other], 'all', '', 'any', {})
  assert.match(flat, /data-drop-status="ready">[^]*data-drag-id="k"/, 'in its status by default')

  const nested = listHtml([parent, kid, other], 'all', '', 'any', {}, true, new Map(), {}, true)
  assert.match(nested, /data-drop-status="doing"><div class="row"[^>]*data-drag-id="p">[^]*?<div class="row is-child"[^>]*data-drag-id="k">/)
  assert.match(nested, /In progress<span class="n">2<\/span>/, 'the group counts every row it shows, sub-issues included')
  assert.ok(!/data-drag-id="k"/.test(nested.split('data-drop-status="ready"')[1] ?? ''), 'not in its own status group')
  assert.ok(!/↳/.test(nested), 'indented under its parent, it drops the parent label')

  const alone = listHtml([parent, kid], 'all', 'Kid', 'any', {}, true, new Map(), {}, true)
  assert.match(alone, /<div class="row"[^>]*data-drag-id="k">[^]*↳ WEB-1/, 'a hidden parent leaves it in its own group')
})

test('rows: the parent label and sub-issue chip stay outside the title, whose chips give way first; nested rows are flat rows indented, without the parent label', () => {
  const parent = todo({ id: 'p', ref: 'WEB-1', title: 'Parent', status: 'doing', project: 'Web', tags: ['ui'], links: ['https://github.com/a/b/pull/1'] })
  const kid = todo({ id: 'k', ref: 'WEB-2', title: 'Kid', status: 'doing', parentId: 'p', project: 'Web', tags: ['ui'] })
  const flat = listHtml([parent, kid], 'all', '', 'any', {})
  const rowOf = (html: string, id: string): string => html.match(new RegExp(`<div class="row[^"]*"[^>]*data-drag-id="${id}">[^]*?\\n</div>`))?.[0] ?? ''
  const parentRow = rowOf(flat, 'p')
  const title = parentRow.match(/<button class="title"[^]*?<\/button>/)?.[0] ?? ''
  assert.match(title, /class="project"[^]*class="label"/, 'project and labels wrap away inside the title')
  assert.ok(!title.includes('sub-chip') && !title.includes('parent-label'), 'kept chips are not in the title')
  assert.match(parentRow, /<\/button><span class="row-kin"[^>]*><span class="sub-chip"[^]*<span class="links">[^]*<span class="row-ref">WEB-1<\/span>/, 'then the links (dropped when narrow), then the ref')
  assert.match(rowOf(flat, 'k'), /<\/button><span class="row-kin"[^>]*><span class="parent-label"[^>]*>↳ WEB-1<\/span><\/span><span class="row-ref">/)

  const nested = listHtml([parent, kid], 'all', '', 'any', {}, true, new Map(), {}, true)
  const flatKid = rowOf(flat, 'k').replace('class="row"', 'class="row is-child"').replace(/<span class="row-kin"[^>]*><span class="parent-label"[^>]*>[^<]*<\/span><\/span>/, '')
  assert.equal(rowOf(nested, 'k'), flatKid)
})

test('settings: sub-issues placement', () => {
  const html = settingsHtml({ notes: true, projects: 0, subs: 'parent' }, '')
  assert.match(html, /data-value="parent"><button class="segment"[^>]*aria-checked="false" data-action="set-subs" data-value="status">In their status<\/button><button class="segment"[^>]*aria-checked="true" data-action="set-subs" data-value="parent">Under their parent/)
})

test('todo.txt import: one line per file with its count and Import; busy while running; none without imports', () => {
  const base = { name: 'Web', color: 'teal' as const, repo: '/r/web', folder: 'agent/todos', createdAt: 0, open: 0, total: 0 }
  const imports = [
    { file: 'todo.txt', tasks: 3 },
    { file: 'agent/todos/done.txt', tasks: 1 }
  ]
  const web = { ...base, sync: { ...sync('ok'), imports } }
  const html = projectStatusHtml(web, null)
  const lines = [...html.matchAll(/<span class="import-file"[^>]*>([^<]+)<\/span><span class="import-n">· ([^<]+)<\/span><button[^>]*data-action="project-import" data-tag="Web" data-value="([^"]+)">Import</g)].map((m) => [m[1], m[2], m[3]])
  assert.deepEqual(lines, [
    ['todo.txt', '3 tasks', 'todo.txt'],
    ['agent/todos/done.txt', '1 task', 'agent/todos/done.txt']
  ])
  const busy = projectStatusHtml(web, null, { busy: 'todo.txt', note: null })
  assert.match(busy, /data-value="todo.txt" disabled>Importing…</)
  assert.match(busy, /data-value="agent\/todos\/done.txt" disabled>Import</)
  assert.match(projectStatusHtml({ ...base, sync: sync('ok') }, null, { busy: null, note: { text: 'Imported 3 to-dos', error: false, leaving: false } }), /role="status">Imported 3 to-dos</)
  assert.ok(!projectStatusHtml({ ...base, sync: sync('ok') }, null).includes('project-import'), 'hidden without imports')
  assert.match(projectStatusHtml({ ...web, sync: { ...web.sync, problems: [{ file: 'todo.md', error: 'holds 4 tasks; Todo Kanso reads one to-do per file' }] } }, null), /project-import[^]*proj-problems/)
})
