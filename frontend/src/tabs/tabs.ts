import { computed, shallowReactive, shallowRef } from 'vue'

import { preference } from '../preferences'
import type { Source } from '../reader/reader'

export const showTabBar = preference('porthole.reader.showTabBar', [true, false], true)
export const tabLimit = preference('porthole.reader.tabLimit', saved => {
  const limit = Number(saved)
  return Number.isSafeInteger(limit) && limit > 0 ? limit : undefined
}, 0)

export interface ReadingTab {
  source: Source
  pinned: boolean
  lastUsed: number
}

export type CloseTabs = 'one' | 'others' | 'all'

export function useTabs() {
  const tabs = shallowRef<ReadingTab[]>([])
  let sequence = 0
  const byUse = computed(() => [...tabs.value].sort((a, b) => b.lastUsed - a.lastUsed))
  const active = computed(() => byUse.value[0])

  function trim() {
    const excess = tabs.value.length - tabLimit.value
    if (!tabLimit.value || excess <= 0) return
    // Always keep the current file, even when pinned tabs already fill the limit.
    const oldest = new Set(byUse.value.slice(1).filter(tab => !tab.pinned).slice(-excess))
    tabs.value = tabs.value.filter(tab => !oldest.has(tab))
  }

  function setLimit(limit: number) {
    tabLimit.value = limit
    trim()
  }

  function find(path: string) {
    return tabs.value.find(tab => tab.source.path === path)
  }

  function activate(tab: ReadingTab) {
    tab.lastUsed = ++sequence
  }

  function show(source: Source) {
    const tab = find(source.path)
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

  return { tabs, active, find, activate, show, togglePin, close, move, setLimit }
}
