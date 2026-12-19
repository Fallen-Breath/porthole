import { computed, onScopeDispose, proxyRefs, shallowRef, useId, watch, type Ref } from 'vue'

import type { DirectoryEntry } from '../api/directory'
import { readFile } from '../api/file'
import { onLoginDismissed, session } from '../auth/session'
import { displayPath } from '../files/directory'
import { useNotices } from '../notices'
import { preference } from '../preferences'
import { fileError, type Source } from '../reader/reader'
import { useTabGroups, type CloseTabs, type ReadingTab, type SavedTab, type TabGroup } from './tabs'

export const tabLimit = preference('porthole.reader.tabLimit', saved => {
  const limit = Number(saved)
  return Number.isSafeInteger(limit) && limit > 0 ? limit : undefined
}, 0)

type OpenFile = { path: string; item?: DirectoryEntry; retrying?: boolean } & (
  | { from: 'files' | 'recent' | 'tab'; opened: (foreground: boolean) => void; retry: () => void }
  | { from: 'refresh' }
  | { from: 'resume' }
  | { from: 'navigation'; opened: () => void }
)

export function useReadingPanes(
  root: string,
  recentVisible: Ref<boolean>,
  saved: { tabs: SavedTab[][]; active: number } | undefined,
) {
  const notices = useNotices()
  const { groups, setLimit } = useTabGroups(tabLimit, saved?.tabs)
  const panes = groups.map(createPane)
  type Pane = typeof panes[number]

  // A first read into the empty pane can still fail. Keep the existing file visible
  // until the other pane actually has something to show.
  const target = shallowRef(panes[saved?.active ?? 0]!)
  const current = computed(() => target.value.group.active ? target.value : panes.find(p => p.group.active) ?? target.value)
  const both = computed(() => panes.every(pane => pane.group.active))
  const source = computed(() => current.value.group.active?.source)

  function createPane(group: TabGroup, index: number) {
    const noticeKey = 'open-file-' + useId()
    const navigationKey = noticeKey + '-navigation'
    const pending = shallowRef<OpenFile>()
    const refreshed = shallowRef<Source>()
    let refreshTimer: number | undefined
    const recentFailure = shallowRef<{ path: string; message: string }>()

    const opening = computed(() => {
      const request = pending.value
      if (request && request.from !== 'refresh' && request.from !== 'resume') return request
    })

    function cancelOpening() {
      if (opening.value) cancel()
    }

    function cancelRecent(path?: string) {
      if (path && pending.value?.path !== path && recentFailure.value?.path !== path) return
      if (pending.value?.from === 'recent') pending.value = undefined
      recentFailure.value = undefined
    }

    function cancelNavigation() {
      if (pending.value?.from === 'navigation') pending.value = undefined
      // A failed read has no pending request, but its retry still belongs to the old visit.
      notices.close(navigationKey)
    }

    function cancel() {
      window.clearTimeout(refreshTimer)
      refreshed.value = undefined
      pending.value = undefined
      recentFailure.value = undefined
      notices.close(noticeKey)
      notices.close(navigationKey)
    }
    onScopeDispose(cancel)

    function open(request: OpenFile) {
      if (pending.value?.path === request.path && pending.value.from === request.from) return
      cancel()
      pending.value = request
    }

    onLoginDismissed(() => { pending.value = undefined })

    watch([pending, () => session.state], async ([request, state], _, onCleanup) => {
      if (!request) return
      if (state === 'expired') return session.requestLogin()
      if (state !== 'authenticated' && state !== 'disabled') return

      const { path, from } = request
      const previous = group.find(path)?.source
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      const { signal } = controller
      try {
        // A manual refresh must pick up edits that the weak ETag can miss.
        const cached = previous?.content
        const etag = (from === 'files' || from === 'recent') && cached && 'text' in cached ? cached.etag : undefined
        const result = await readFile({ root, path }, signal, etag)
        if (signal.aborted || pending.value !== request) return
        if (result === 'unauthenticated') return session.expire()

        pending.value = undefined
        const content = result === 'notModified' ? cached! : result
        // Only an existing text preview needs protection against an unreadable replacement.
        const keepText = from === 'refresh' && cached && 'text' in cached
        if (typeof content !== 'string' && (!keepText || 'text' in content)) {
          if (previous && 'error' in content) previous.position = undefined
          if (from === 'refresh' || from === 'resume') {
            if (!previous) return
            previous.content = content
            previous.refreshError = undefined
            if (from === 'resume') return
            refreshed.value = previous
            refreshTimer = window.setTimeout(() => { refreshed.value = undefined }, 800)
          } else {
            group.show({ content, path, item: request.item, position: previous?.position })
            request.opened(target.value.group === group)
          }
          return
        }

        const error = typeof content === 'string' ? content : content.error
        const message = fileError(error)
        if (previous) previous.refreshError = error
        if (from === 'resume') return
        if (from === 'refresh') {
          notices.show(noticeKey, {
            path: displayPath(path), message, retry: () => open(request),
            resolved: () => group.find(path)?.source !== previous,
          })
        } else if (from === 'recent' && recentVisible.value) {
          recentFailure.value = { path, message }
        } else if (from === 'navigation') {
          notices.show(navigationKey, {
            path: displayPath(path), message, retry: () => open({ ...request, retrying: true }),
          })
        } else notices.show(noticeKey, { path: displayPath(path), message, retry: request.retry })
      } catch (error) {
        if (!signal.aborted) throw error
      }
    })

    return proxyRefs({
      index, group, pending, opening, refreshed, recentFailure,
      open, cancel, cancelOpening, cancelRecent, cancelNavigation,
    })
  }

  const visibleOpenings = computed(() => panes.flatMap(pane => {
    const request = pane.opening
    if (!request || (request.from === 'recent' && recentVisible.value)) return []
    return [{ pane, request }]
  }))
  const recentReads = computed(() => ({
    pending: panes.flatMap(pane => pane.opening?.from === 'recent' ? [pane.opening.path] : []),
    failures: panes.flatMap(pane => pane.recentFailure ? [pane.recentFailure] : []),
  }))
  watch(recentVisible, visible => {
    if (visible) return
    // One pane can close the list on success while the other is still reading.
    for (const pane of panes) pane.recentFailure = undefined
  })

  function cancelRecent(path?: string) {
    for (const pane of panes) pane.cancelRecent(path)
  }

  function cancelOpenings() {
    for (const pane of panes) pane.cancelOpening()
    // An empty pane may have been waiting for its first file.
    activate(current.value)
  }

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

  return {
    panes, current, source, both, other, activate, select, close, splitTab, setLimit,
    visibleOpenings, recentReads, cancelRecent, cancelOpenings,
  }
}
