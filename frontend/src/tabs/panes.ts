import { computed, proxyRefs, shallowRef, type Ref } from 'vue'

import { useFileOpening, type OpenFile, type Source } from '../reader/reader'
import { useTabGroups, type CloseTabs, type ReadingTab, type SavedTab } from './tabs'

export function useReadingPanes(
  root: string,
  recentVisible: Ref<boolean>,
  saved: { tabs: SavedTab[][]; active: number } | undefined,
  opened: (request: OpenFile, foreground: boolean) => void,
) {
  const { groups, setLimit } = useTabGroups(saved?.tabs)
  const panes = groups.map((group, index) => {
    const foreground = (): boolean => target.value.group === group
    const opening = useFileOpening(root, path => group.find(path)?.source, foreground, recentVisible, (file, request) => {
      group.show(file)
      if (request.from === 'navigation') request.opened()
      else opened(request, foreground())
    })
    return proxyRefs({ index, group, ...opening })
  })
  type Pane = typeof panes[number]

  // A first read into the empty pane can still fail. Keep the existing file visible
  // until the other pane actually has something to show.
  const target = shallowRef(panes[saved?.active ?? 0]!)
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

  function select(pane: Pane, tab: ReadingTab) {
    target.value = pane
    pane.cancel()
    pane.group.activate(tab)
  }

  function splitTab(pane: Pane, file: Source) {
    target.value = pane
    pane.cancel()
    pane.group.show(file)
  }

  function close(pane: Pane, tab: ReadingTab, mode: CloseTabs) {
    if (mode !== 'one' || pane.pending?.path === tab.source.path) pane.cancel()
    pane.group.close(tab, mode)
    if (!pane.group.active && other(pane).group.active) activate(other(pane))
  }

  return { panes, current, source, both, other, activate, select, close, splitTab, setLimit }
}
