/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ref } from 'vue'

import { useTabGroups, type TabGroup } from '../tabs.ts'

function paths(group: TabGroup) {
  return group.tabs.map(tab => tab.source.path).sort()
}

test('reopening a path reuses the tab in that pane only', () => {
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

test('closing the active tab returns to the last used tab after reordering', () => {
  const [group] = useTabGroups(ref(0)).groups
  for (const path of ['a', 'b', 'c', 'd']) group.show({ path })
  group.activate(group.find('b')!)
  group.activate(group.find('d')!)
  group.move(group.find('d')!, 0)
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

  left.close(left.find('keep')!, 'others')
  assert.deepEqual(paths(left), ['keep', 'pinned'])
  left.close(left.find('keep')!, 'all')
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
  left.activate(left.find('a')!)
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
