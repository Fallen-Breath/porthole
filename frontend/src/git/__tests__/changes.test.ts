/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { changeRows, diffScope } from '../changeRows.ts'
import { reviewPosition, startReview } from '../reviewOrder.ts'
import { addChanges, changeCount, newStatus } from '../status.ts'

const head = { branch: 'main', commit: 'a'.repeat(40) }

test('zero known changes is conclusive only after a complete scan', () => {
  const status = newStatus(head)
  assert.equal(changeCount(status).count, 0)
  assert.equal(changeCount(status).partial, true)
  status.incomplete = false
  assert.equal(changeCount(status).count, 0)
  assert.equal(changeCount(status).partial, false)
})

test('two comparisons at one path count as one file, including after filtering', () => {
  const status = newStatus(head)
  addChanges(status, [{ path: 'edit.ts', staged: 'M' }, { path: 'replace.ts', staged: 'D' }])
  addChanges(status, [{ path: 'edit.ts', unstaged: 'M' }])
  addChanges(status, [{ path: 'replace.ts', untracked: true }])
  assert.equal(changeCount(status).count, 2)

  for (const [path, second] of [['edit.ts', 'unstaged'], ['replace.ts', 'untracked']] as const) {
    const grouped = changeRows(status, true, path, '', new Set())
    assert.equal(grouped.count, 1)
    assert.deepEqual(grouped.rows.map(diffScope).filter(Boolean).sort(), ['staged', second])
    const combined = changeRows(status, false, path, '', new Set())
    assert.equal(combined.count, 1)
    assert.deepEqual(combined.rows.filter(row => diffScope(row) === 'all').map(row => row.path), [path])

    const review = startReview(true, { query: path, prefix: '' })
    review.append(status)
    const staged = reviewPosition({ path, scope: 'staged' }, review.order)!
    const other = reviewPosition({ path, scope: second }, review.order)!
    assert.equal(staged.total, 2)
    assert.deepEqual([staged.number, other.number].sort(), [1, 2])
  }
})

test('two successive renames keep both steps and a new file at the old path', () => {
  const status = newStatus(head)
  addChanges(status, [{ path: 'b', original: 'a', staged: 'R' }])
  addChanges(status, [{ path: 'c', original: 'b', unstaged: 'R' }])
  addChanges(status, [{ path: 'a', untracked: true }])

  const grouped = changeRows(status, true, '', '', new Set())
  const files = grouped.rows.filter(row => row.change)
  assert.deepEqual(files.map(row => [diffScope(row), row.change?.original, row.path]).sort(), [
    ['staged', 'a', 'b'], ['unstaged', 'b', 'c'], ['untracked', undefined, 'a'],
  ])
  const combined = changeRows(status, false, '', '', new Set())
  assert.equal(combined.count, 2)
  assert.deepEqual(combined.rows.filter(row => row.change).map(row => [row.path, row.change?.original]).sort(), [
    ['a', undefined], ['c', 'a'],
  ])
})

test('a combined review appends later matches without moving earlier entries or counting conflicts', () => {
  const status = newStatus(head)
  const current = { path: 'src/button.ts', scope: 'all' } as const
  addChanges(status, [{ path: 'src/merge.ts', conflict: ['b'.repeat(40), 'c'.repeat(40), 'd'.repeat(40)] }])
  addChanges(status, [{ path: current.path, unstaged: 'M' }])
  const list = changeRows(status, false, '.ts', 'src/', new Set())
  assert.equal(list.count, 2)
  assert.ok(list.rows.some(row => row.path === 'src/merge.ts' && row.change?.conflict))
  const review = startReview(false, { query: '.ts', prefix: 'src/' })
  review.append(status)
  assert.equal(reviewPosition(current, review.order)?.total, 1)

  addChanges(status, [
    { path: 'src/alert.ts', unstaged: 'M' },
    { path: 'src/notes.md', unstaged: 'M' },
    { path: 'test/button.ts', unstaged: 'M' },
  ])
  review.append(status)
  const position = reviewPosition(current, review.order)!
  assert.equal(position.total, 2)
  assert.equal(position.number, 1)
  assert.ok(position.next)
  assert.equal(position.next.path, 'src/alert.ts')
  assert.equal(position.next.scope, 'all')
  const previous = reviewPosition(position.next, review.order)?.previous
  assert.equal(previous?.path, current.path)
  assert.equal(previous?.scope, current.scope)
})
