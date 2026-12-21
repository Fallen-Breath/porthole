import { shallowReactive } from 'vue'

import type { DiffScope } from '../api/git'
import { changeRows, diffScope, type ChangeRow } from './changeRows.ts'
import type { WorkspaceStatus } from './status'

export type DiffEntry = { path: string; scope: DiffScope }
export type ChangeTarget = (DiffEntry & { order: ReviewOrder }) | { path: string; scope?: never }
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

function comparisons(rows: ChangeRow[], seen?: Set<string>) {
  const entries: DiffEntry[] = []
  for (const row of rows) {
    const scope = diffScope(row)
    if (!scope || seen?.has(row.key)) continue
    seen?.add(row.key)
    entries.push({ path: row.path, scope })
  }
  return entries
}

// Folding hides rows in the sidebar but never removes them from a review.
function reviewRows(status: WorkspaceStatus, grouped: boolean, filter: ReviewFilter) {
  return changeRows(status, grouped, filter.query, filter.prefix, new Set()).rows
}

export function restoreOrder(order: ReviewOrder, scope: DiffScope, status: WorkspaceStatus): ReviewOrder {
  const rows = reviewRows(status, scope !== 'all', order.filter)
  return { ...order, entries: comparisons(rows), incomplete: status.incomplete }
}

// Later batches can sort before an already opened entry. Keep the existing
// sequence and retain the lookup set only for the duration of this scan.
export function startReview(grouped: boolean, filter: ReviewFilter) {
  const order = newReview(filter)
  const seen = new Set<string>()
  function append(status: WorkspaceStatus, rows = reviewRows(status, grouped, filter)) {
    const added = comparisons(rows, seen)
    if (added.length) order.entries = order.entries.concat(added)
    order.incomplete = status.incomplete
  }
  return { order, append }
}

export function reviewPosition(current: DiffEntry, order?: ReviewOrder) {
  if (!order) return
  const { entries, gone } = order
  const index = entries.findIndex(entry => entry.scope === current.scope && entry.path === current.path)
  if (index < 0) return
  function adjacent(step: number) {
    let i = index + step
    while (entries[i] && gone.has(entries[i]!)) i += step
    return entries[i]
  }
  return { number: index + 1, total: entries.length, incomplete: order.incomplete, previous: adjacent(-1), next: adjacent(1) }
}
