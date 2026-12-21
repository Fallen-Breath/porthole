import { shallowReactive } from 'vue'

import type { Change, DiffScope } from '../api/git'
import type { WorkspaceStatus } from './status'

type Group = DiffScope | 'conflicts' | 'untrackedFolders' | 'modules'

export type DiffEntry = { path: string; scope: DiffScope }
export type ReviewFilter = { query: string; prefix: string }

export interface ReviewOrder {
  filter: ReviewFilter
  entries: DiffEntry[]
  gone: Set<DiffEntry>
  incomplete: boolean
}

export function newReview(filter: ReviewFilter) {
  return shallowReactive<ReviewOrder>({
    filter, entries: [], gone: shallowReactive(new Set<DiffEntry>()), incomplete: true,
  })
}

export type ListSnapshot = {
  grouped: boolean
  query: string
  local: boolean
  collapsed: string[]
  cursor: string
  offset: number
}

export type ChangeTarget = (DiffEntry & { order: ReviewOrder }) | { path: string; scope?: never }

interface Folder {
  folders: Map<string, Folder>
  files: Change[]
  count: number
}

export interface ChangeRow {
  key: string
  group: Group
  path: string
  name: string
  depth: number
  parent: number
  count: number
  expanded?: boolean
  change?: Change
}

export function diffScope({ group, change }: ChangeRow) {
  if (!change || change.conflict || group === 'conflicts' || group === 'untrackedFolders' || group === 'modules') return
  return group
}

export function comparisons(rows: ChangeRow[], seen?: Set<string>) {
  const entries: DiffEntry[] = []
  for (const row of rows) {
    const scope = diffScope(row)
    if (!scope || seen?.has(row.key)) continue
    seen?.add(row.key)
    entries.push({ path: row.path, scope })
  }
  return entries
}

export function changeMarks(change: Change) {
  if (change.conflict) return ['!']
  return [...new Set([change.staged, change.unstaged, change.untracked ? 'U' : undefined].filter(Boolean))]
}

function folder(): Folder {
  return { folders: new Map(), files: [], count: 0 }
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function changeRows(
  status: WorkspaceStatus, grouped: boolean, filter: string, prefix: string, collapsed: ReadonlySet<string>,
  view: 'tree' | 'list' = 'tree',
) {
  const rows: ChangeRow[] = []
  const query = filter.toLowerCase()
  const matches = (path: string) => path.startsWith(prefix) && (!query || path.toLowerCase().includes(query))
  const includes = (c: Change) => matches(c.path) || (c.original && matches(c.original))

  function section(group: Group, entries: Iterable<Change>) {
    const root = folder()
    for (const c of entries) {
      if (!includes(c)) continue

      let current = root
      current.count++
      const parts = c.path.split('/')
      if (group === 'untrackedFolders') parts.pop()
      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i]!
        if (!current.folders.has(part)) current.folders.set(part, folder())
        current = current.folders.get(part)!
        current.count++
      }
      current.files.push(c)
    }
    if (!root.count) return

    function visit(node: Folder, path: string, name: string, depth: number, parent: number) {
      // Both views visit files in the same review order. Only the tree emits directory rows.
      if (path ? view === 'tree' : group !== 'all') {
        const key = group + '/' + path
        const expanded = !collapsed.has(key)
        parent = rows.push({ key, group, path, name, depth, parent, count: node.count, expanded }) - 1
        if (!expanded) return
        if (path) depth++
      }
      for (const [part, child] of [...node.folders].sort(([a], [b]) => order.compare(a, b))) {
        let leaf = child
        let label = part
        while (!leaf.files.length && leaf.folders.size === 1) {
          const [next, branch] = leaf.folders.entries().next().value!
          label += '/' + next
          leaf = branch
        }
        visit(leaf, path + label + '/', label, depth, parent)
      }
      for (const change of node.files.sort((a, b) => order.compare(a.path, b.path))) {
        const name = change.path.slice(path.length)
        rows.push({ key: group + ':' + change.path, group, path: change.path, name, depth, parent, count: 1, change })
      }
    }
    visit(root, '', '', 0, -1)
  }

  if (grouped) {
    section('conflicts', status.conflicts)
    section('staged', status.staged)
    section('unstaged', status.unstaged)
    section('untracked', status.untracked)
  } else {
    section('all', status.files.values())
  }
  section('untrackedFolders', status.untrackedFolders)
  section('modules', status.modules)
  if (!query && !prefix) return { rows, count: status.files.size }
  // Count final paths even when the groups show two steps of a rename.
  // A search in the grouped view can also match the intermediate name.
  const matched = new Set<string>()
  for (const c of status.files.values()) {
    if (includes(c)) matched.add(c.path)
  }
  if (grouped) {
    for (const c of status.unstaged) {
      if (c.original && matches(c.original)) matched.add(c.path)
    }
  }
  return { rows, count: matched.size }
}
