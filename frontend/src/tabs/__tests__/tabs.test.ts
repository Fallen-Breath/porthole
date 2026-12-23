/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ref } from 'vue'

import { tabKey, tabsForReload, useTabGroups, type TabGroup } from '../tabs.ts'

function paths(group: TabGroup) {
  return group.tabs.map(tab => tab.source.path).sort()
}

test('reopening a path reuses the unpaused tab in that pane only', () => {
  const [left, right] = useTabGroups(ref(0)).groups
  left.show({ path: 'src/main.go' })
  right.show({ path: 'src/main.go' })
  left.togglePin(left.active!)
  left.show({ path: 'cmd/main.go' })
  assert.equal(right.active?.source.path, 'src/main.go')

  left.show({ path: 'src/main.go' })
  assert.deepEqual(paths(left), ['cmd/main.go', 'src/main.go'])
  assert.equal(left.active?.source.path, 'src/main.go')
  assert.equal(left.active?.pinned, true)
  assert.equal(right.active?.pinned, false)
})

test('a visit can return to the paused copy after the current file is reopened', () => {
  const [group] = useTabGroups(ref(0)).groups
  const path = 'main.go'
  const key = tabKey({ path })
  const position = { line: 2, column: 1, top: 1, left: 0 }
  group.show({ path, content: { text: 'a\nold', size: 5 }, position: { ...position } })
  const original = group.active!
  original.source.paused = true

  group.show({ path, content: { text: 'new', size: 3 } })
  const current = group.active!
  group.show({ path, content: { text: 'latest', size: 6 } })
  assert.equal(group.tabs.length, 2)
  assert.equal(group.active?.id, current.id)
  assert.equal(group.find(key)?.id, current.id)
  const saved = group.find(key, original.id)
  assert.ok(saved && saved.id === original.id)
  assert.ok(saved.source.paused && saved.source.content && 'text' in saved.source.content)
  assert.equal(saved.source.content.text, 'a\nold')
  assert.deepEqual(saved.source.position, position)

  group.close(original, 'one')
  assert.equal(group.find(key, original.id)?.id, current.id)
})

test('an index tab follows its path independently of a paused copy and a commit', () => {
  const [group] = useTabGroups(ref(0)).groups
  const file = { root: '/work', path: 'main.go' }
  const version = { repositoryPath: file.root, blob: 'old' }
  group.show({ ...file, version, content: { text: 'old', size: 3 } })
  const current = group.active!
  group.show({ ...file, version: { ...version, blob: 'new' }, content: { text: 'new', size: 3 } })
  assert.equal(group.active?.id, current.id)
  group.show({ ...file, version, content: { text: 'old', size: 3 }, paused: true })
  group.show({ ...file, version: { ...version, commit: 'fixed' }, content: { text: 'old', size: 3 } })
  assert.equal(group.tabs.length, 3)
  assert.equal(group.find(tabKey({ ...file, version }))?.id, current.id)
  assert.ok(!current.source.scope)
  assert.equal(current.source.version?.blob, 'new')
})

test('reload combines the most recent position and any pin for the same target', () => {
  const position = { line: 37, column: 2, top: 25, left: 0 }
  const saved = tabsForReload([
    { path: 'a', pinned: false, lastUsed: 3, position: { ...position } },
    { path: 'b', pinned: false, lastUsed: 2 },
    { path: 'a', pinned: true, lastUsed: 1, position: { ...position, line: 8, top: 1 } },
  ])
  const [group] = useTabGroups(ref(0), [saved]).groups
  assert.deepEqual(paths(group), ['a', 'b'])
  const tab = group.find(tabKey({ path: 'a' }))!
  assert.equal(tab.pinned, true)
  assert.ok(!tab.source.scope)
  assert.deepEqual(tab.source.position, position)
})

test('a file and its comparisons in different worktrees and scopes keep separate tabs', () => {
  const [group] = useTabGroups(ref(0)).groups
  const path = 'src/main.go'
  const staged = { root: '/work/a', repositoryPath: '/work/a', path, scope: 'staged' } as const
  group.show({ path })
  group.show(staged)
  group.togglePin(group.active!)
  group.show({ ...staged, scope: 'unstaged' })
  group.show({ ...staged, root: '/work/b', repositoryPath: '/work/b' })
  assert.equal(group.tabs.length, 4)
  assert.equal(group.active?.pinned, false)

  group.show({ ...staged })
  assert.equal(group.tabs.length, 4)
  assert.equal(group.active?.source.root, '/work/a')
  assert.equal(group.active?.source.scope, 'staged')
  assert.equal(group.active?.pinned, true)
})

test('closing the active tab returns to the last used tab after reordering', () => {
  const [group] = useTabGroups(ref(0)).groups
  for (const path of ['a', 'b', 'c', 'd']) group.show({ path })
  group.activate(group.find(tabKey({ path: 'b' }))!)
  const d = group.find(tabKey({ path: 'd' }))!
  group.activate(d)
  group.move(d, 0)
  assert.equal(group.tabs[0]?.source.path, 'd')
  assert.equal(group.active?.source.path, 'd')

  group.close(group.active!, 'one')
  assert.equal(group.active?.source.path, 'b')
})

test('bulk close keeps pinned tabs and leaves the other pane alone', () => {
  const [left, right] = useTabGroups(ref(0)).groups
  left.show({ path: 'pinned' })
  left.togglePin(left.active!)
  left.show({ path: 'other' })
  left.show({ path: 'keep' })
  right.show({ path: 'other' })

  const keep = left.find(tabKey({ path: 'keep' }))!
  left.close(keep, 'others')
  assert.deepEqual(paths(left), ['keep', 'pinned'])
  left.close(keep, 'all')
  assert.deepEqual(paths(left), ['pinned'])
  assert.deepEqual(paths(right), ['other'])
})

test('the tab limit evicts the least recently used unpinned tabs across both panes', () => {
  const { groups: [left, right], setLimit } = useTabGroups(ref(0))
  left.show({ path: 'pinned' })
  left.togglePin(left.active!)
  left.show({ path: 'a' })
  right.show({ path: 'b' })
  left.show({ path: 'c' })
  left.activate(left.find(tabKey({ path: 'a' }))!)
  right.show({ path: 'd' })
  left.show({ path: 'e' })

  // Reactivating a made b and then c the oldest eligible tabs.
  setLimit(5)
  assert.deepEqual(paths(left), ['a', 'c', 'e', 'pinned'])
  assert.deepEqual(paths(right), ['d'])

  right.show({ path: 'f' })
  assert.deepEqual(paths(left), ['a', 'e', 'pinned'])
  assert.deepEqual(paths(right), ['d', 'f'])
})
