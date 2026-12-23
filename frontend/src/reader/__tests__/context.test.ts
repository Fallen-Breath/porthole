/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { fillContext, refreshDiff } from '../context.ts'
import type { DiffPage } from '../reader.ts'

const original = 'one\ntwo\nthree\nfour\nfive\nsix\nold\n'

function openedDiff(): DiffPage {
  const path = 'notes.txt'
  const page: DiffPage = {
    root: '/work', repositoryPath: '/work', path, scope: 'unstaged', updated: 0, elapsedMs: 0,
    content: {
      kind: 'text', version: 'first', added: 1, deleted: 1,
      old: { path, source: 'index', id: 'staged', lines: 7 },
      new: { path, source: 'worktree', id: 'disk', lines: 7 },
      hunks: [{
        oldStart: 4, oldLines: 4, newStart: 4, newLines: 4,
        lines: [' four\n', ' five\n', ' six\n', '-old\n', '+new\n'],
      }],
    },
  }
  fillContext(page, original, { range: { first: 2, last: 3 } })
  return page
}

test('expanded lines follow their text when the old side of a diff changes', () => {
  const page = openedDiff()
  const { content } = page
  refreshDiff(page, {
    ...content, version: 'second',
    old: { ...content.old, id: 'restaged', lines: 8 },
    new: { ...content.new, id: 'updated', lines: 8 },
    hunks: [{ ...content.hunks[0]!, oldStart: 5, newStart: 5 }],
  }, 'zero\n' + original)

  assert.equal(page.content.version, 'second')
  assert.equal(page.content.hunks[0]?.oldStart, 5)
  const context = page.context
  assert.ok(context?.shown)
  assert.equal(context.lines[0], 'zero\n')
  assert.deepEqual(context.lines.slice(2, 4), ['two\n', 'three\n'])
  assert.ok(context.shown === 'all' || (context.shown[2] && context.shown[3]))
})

test('committing the index updates the original and version without losing expanded lines', () => {
  const page = openedDiff()
  refreshDiff(page, {
    ...page.content, version: 'committed', old: { ...page.content.old, commit: 'head' },
  })

  assert.equal(page.content.old.commit, 'head')
  assert.equal(page.content.old.id, 'staged')
  assert.equal(page.content.version, 'committed')
  const context = page.context
  assert.ok(context?.shown)
  assert.deepEqual(context.lines.slice(1, 3), ['two\n', 'three\n'])
  assert.ok(context.shown === 'all' || (context.shown[1] && context.shown[2]))
})
