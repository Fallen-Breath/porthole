import { computed, proxyRefs, shallowRef, type Ref } from 'vue'

import { useFileOpening, type OpenFile, type Source } from '../reader/reader'
import { useTabGroups, type CloseTabs, type ReadingTab } from './tabs'

export function useReadingPanes(
  root: string,
  recentVisible: Ref<boolean>,
  opened: (path: string, recent: boolean, foreground: boolean) => void,
) {
  const { groups, setLimit } = useTabGroups()
  const panes = groups.map((group, index) => {
    const foreground = (): boolean => target.value.group === group
    const opening = useFileOpening(root, path => group.find(path)?.source, foreground, recentVisible, (file, recent) => {
      group.show(file)
      opened(file.path, recent, foreground())
    })
    return proxyRefs({ index, group, ...opening })
  })
  type Pane = typeof panes[number]

  // A first read into the empty pane can still fail. Keep the existing file visible
  // until the other pane actually has something to show.
  const target = shallowRef(panes[0]!)
  const current = computed(() => target.value.group.active ? target.value : panes.find(p => p.group.active) ?? target.value)
  const both = computed(() => panes.every(pane => pane.group.active))
  const source = computed(() => current.value.group.active?.source)

  function activate(pane: Pane) {
    if (target.value === pane) return
    target.value = pane
    if (pane.group.active) pane.group.activate(pane.group.active)
  }

  function other(pane: Pane) {
    return panes[1 - pane.index]!
  }

  function open(file: OpenFile, aside: boolean) {
    const pane = aside ? other(current.value) : current.value
    activate(pane)
    pane.open(file)
  }

  function select(pane: Pane, tab: ReadingTab) {
    target.value = pane
    pane.cancel()
    pane.group.activate(tab)
  }

  function splitTab(origin: Pane, file: Source) {
    const pane = other(origin)
    const existing = pane.group.find(file.path)
    if (existing) select(pane, existing)
    else {
      target.value = pane
      pane.cancel()
      pane.group.show(file)
    }
  }

  function close(pane: Pane, tab: ReadingTab, mode: CloseTabs) {
    if (mode !== 'one' || pane.pending?.path === tab.source.path) pane.cancel()
    pane.group.close(tab, mode)
    if (!pane.group.active && other(pane).group.active) activate(other(pane))
  }

  return { panes, target, current, source, both, other, activate, select, close, splitTab, open, setLimit }
}
