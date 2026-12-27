/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { expanded, fillContext, hasContext, refreshDiff, updateOriginal } from '../context.ts'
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

test('changing the commit for an index entry preserves the comparison and expanded lines', () => {
  const page = openedDiff()

  for (const commit of ['head', undefined]) {
    updateOriginal(page, commit)
    assert.equal(page.content.old.commit, commit)
    assert.equal(page.content.old.id, 'staged')
    assert.equal(page.content.version, 'first')
    assert.ok(page.context)
    const { lines, shown } = page.context
    assert.ok(shown && shown !== 'all')
    assert.deepEqual(lines.filter((_, i) => shown[i]), ['two\n', 'three\n'])
  }
})

test('a fully expanded whitespace-only diff stays open across a switch through a patch with no gaps', () => {
  const path = 'notes.txt'
  const disk = '\tone\ntwo  \n'
  const page: DiffPage = {
    root: '/work', repositoryPath: '/work', path, scope: 'unstaged', updated: 0, elapsedMs: 0,
    content: {
      kind: 'text', version: 'filtered', ignoreWhitespace: true, whitespaceOnly: true,
      old: { path, source: 'index', id: 'staged', lines: 2 },
      new: { path, source: 'worktree', id: 'disk', lines: 2 },
      added: 0, deleted: 0, hunks: [],
    },
  }
  const filtered = page.content
  assert.ok(hasContext(filtered))
  fillContext(page, disk, { range: 'all' })
  refreshDiff(page, {
    kind: 'text', version: 'full', old: filtered.old, new: filtered.new, added: 2, deleted: 2,
    hunks: [{
      oldStart: 1, oldLines: 2, newStart: 1, newLines: 2,
      lines: ['-one\n', '-two\n', '+\tone\n', '+two  \n'],
    }],
  })
  refreshDiff(page, filtered, disk)

  assert.ok(page.context && expanded(page.context))
  assert.equal(page.context.shown, 'all')
  assert.deepEqual(page.context.lines, ['\tone\n', 'two  \n'])
})

test('switching comparison rules folds a partially expanded gap without removing it', () => {
  const page = openedDiff()
  assert.ok(expanded(page.context))
  refreshDiff(page, { ...page.content, version: 'filtered', ignoreWhitespace: true })
  assert.ok(hasContext(page.content))
  assert.equal(expanded(page.context), false)
})
