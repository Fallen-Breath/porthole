import { computed, proxyRefs, shallowReactive, shallowRef, type Ref } from 'vue'

import type { ViewPosition } from '../reader/editor'
import type { ReadingPage, Source } from '../reader/reader'

type TabTarget = Pick<ReadingPage, 'path' | 'root' | 'scope'> & Pick<Source, 'version'>

export function tabKey({ path, root, scope, version }: TabTarget) {
  if (version) return [root, path, version.commit, version.blob].join('\0')
  return root ? [root, scope, path].join('\0') : path
}

export interface ReadingTab {
  source: ReadingPage
  pinned: boolean
  lastUsed: number
}

export type CloseTabs = 'one' | 'others' | 'all'
export type TabGroup = ReturnType<typeof useTabGroups>['groups'][number]

export type SavedTab = { path: string; pinned: boolean; lastUsed: number; position?: ViewPosition }

export function useTabGroups(tabLimit: Ref<number>, saved?: SavedTab[][]) {
  let sequence = 0

  function createGroup(items: SavedTab[] = []) {
    const tabs = shallowRef<ReadingTab[]>(items.map(({ path, position, pinned, lastUsed }) => {
      sequence = Math.max(sequence, lastUsed)
      return shallowReactive({ source: shallowReactive<Source>({ path, position }), pinned, lastUsed })
    }))
    const active = computed(() => tabs.value.reduce<ReadingTab | undefined>((latest, tab) =>
      !latest || tab.lastUsed > latest.lastUsed ? tab : latest, undefined))

    function find(key: string) {
      return tabs.value.find(tab => tabKey(tab.source) === key)
    }

    function activate(tab: ReadingTab) {
      tab.lastUsed = ++sequence
    }

    function show(file: ReadingPage) {
      const source = shallowReactive(file)
      const tab = find(tabKey(source))
      if (tab) {
        tab.source = source
        activate(tab)
      } else {
        tabs.value = [...tabs.value, shallowReactive({ source, pinned: false, lastUsed: ++sequence })]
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

    return proxyRefs({ tabs, active, find, activate, show, togglePin, close, move })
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
