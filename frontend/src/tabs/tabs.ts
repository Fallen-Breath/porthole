import { computed, proxyRefs, shallowReactive, shallowRef, type Ref } from 'vue'

import type { ViewPosition } from '../reader/editor'
import type { ReadingPage, Source, UnloadedDiff } from '../reader/reader'

type TabTarget = Pick<ReadingPage, 'path' | 'root' | 'scope'> & Pick<Source, 'version'>

export function tabKey({ path, root, scope, version }: TabTarget) {
  if (version?.commit) return [root, path, version.commit, version.blob].join('\0')
  if (version) return [root, 'index', path].join('\0')
  return root ? [root, scope, path].join('\0') : path
}

export interface ReadingTab {
  id: symbol
  source: ReadingPage
  refreshing?: boolean
  fullProgress?: number | null // Waiting for the byte count, then percentage received.
  interacting?: boolean
  refreshConfirmation?: number
  loadError?: string
  pinned: boolean
  lastUsed: number
}

export type CloseTabs = 'one' | 'others' | 'all'
export type TabGroup = ReturnType<typeof useTabGroups>['groups'][number]

export type SavedTab = Pick<ReadingTab, 'pinned' | 'lastUsed'> & (
  | Pick<Source, 'root' | 'path' | 'version' | 'scope'> & { position?: ViewPosition }
  | UnloadedDiff
)

// Reload ends pauses. Keep the most recently used position and any pin in this pane.
export function tabsForReload(tabs: SavedTab[]) {
  const saved = new Map<string, SavedTab>()
  for (const tab of tabs) {
    const key = tabKey(tab)
    const other = saved.get(key)
    const latest = other && other.lastUsed > tab.lastUsed ? other : tab
    if (other?.pinned || tab.pinned) latest.pinned = true
    saved.set(key, latest)
  }
  return [...saved.values()]
}

export function useTabGroups(tabLimit: Ref<number>, saved?: SavedTab[][]) {
  let sequence = 0

  function createGroup(items: SavedTab[] = []) {
    const tabs = shallowRef<ReadingTab[]>(items.map(({ pinned, lastUsed, ...source }) => {
      sequence = Math.max(sequence, lastUsed)
      return shallowReactive({ id: Symbol(), source: shallowReactive<ReadingPage>(source), pinned, lastUsed })
    }))
    const active = computed(() => tabs.value.reduce<ReadingTab | undefined>((latest, tab) =>
      !latest || tab.lastUsed > latest.lastUsed ? tab : latest, undefined))

    function find(key: string, id?: symbol) {
      let latest: ReadingTab | undefined
      for (const tab of tabs.value) {
        if (tab.id === id) return tab
        if (tab.source.paused) continue
        if (tabKey(tab.source) === key && (!latest || tab.lastUsed > latest.lastUsed)) latest = tab
      }
      return latest
    }

    function activate(tab: ReadingTab) {
      tab.lastUsed = ++sequence
    }

    // A restore fills an existing tab without changing its recency or pane focus.
    function restore(file: ReadingPage) {
      const tab = find(tabKey(file))
      if (!tab) return
      if (file.scope) tab.source = shallowReactive(file)
      else if (!tab.source.scope) {
        // A pending visit already references this source for positioning.
        if (file.content && 'error' in file.content) tab.source.position = undefined
        Object.assign(tab.source, file)
        tab.source.refreshError = undefined
      }
      tab.loadError = undefined
    }

    function show(file: ReadingPage) {
      const source = shallowReactive(file)
      const tab = source.paused ? undefined : find(tabKey(source))
      if (tab) {
        tab.source = source
        tab.loadError = undefined
        activate(tab)
      } else {
        tabs.value = [...tabs.value, shallowReactive({ id: Symbol(), source, pinned: false, lastUsed: ++sequence })]
        trim()
      }
    }

    function togglePin(tab: ReadingTab) {
      tab.pinned = !tab.pinned
    }

    function close(tab: ReadingTab, mode: CloseTabs) {
      tabs.value = tabs.value.filter(other => {
        if (mode === 'one') return other !== tab
        return other.pinned || (mode === 'others' && other === tab)
      })
    }

    function move(tab: ReadingTab, index: number) {
      const next = tabs.value.filter(other => other !== tab)
      next.splice(index, 0, tab)
      tabs.value = next
    }

    return proxyRefs({ tabs, active, find, activate, show, restore, togglePin, close, move })
  }

  const groups = [createGroup(saved?.[0]), createGroup(saved?.[1])] as const

  function trim() {
    if (!tabLimit.value) return
    const excess = groups[0].tabs.length + groups[1].tabs.length - tabLimit.value
    if (excess <= 0) return
    // Keep both current files even when the user is temporarily viewing just one pane.
    const candidates = groups.flatMap(group => group.tabs.filter(tab => !tab.pinned && tab !== group.active))
    const oldest = new Set(candidates.sort((a, b) => a.lastUsed - b.lastUsed).slice(0, excess))
    for (const group of groups) group.tabs = group.tabs.filter(tab => !oldest.has(tab))
  }

  function setLimit(limit: number) {
    tabLimit.value = limit
    trim()
  }

  return { groups, setLimit }
}
