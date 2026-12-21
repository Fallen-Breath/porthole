import { computed, onScopeDispose, proxyRefs, shallowRef, useId, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { readFile } from '../api/file'
import { readBlob, readDiff, type Comparison } from '../api/git'
import { onLoginDismissed, session } from '../auth/session'
import type { Location } from '../files/directory'
import { newReview, type ReviewFilter } from '../git/changeRows'
import { useNotices } from '../notices'
import { preference } from '../preferences'
import { expanded, expand, hasContext, originalLines, refreshContext, restoreContext } from '../reader/context'
import {
  fileError, tabLabel, type DiffBookmark, type DiffPage, type DiffTarget, type Expansion,
  type ReadingPage, type Source, type SourceVersion,
} from '../reader/reader'
import { tabKey, useTabGroups, type CloseTabs, type ReadingTab, type SavedTab, type TabGroup } from './tabs'

export const tabLimit = preference('porthole.reader.tabLimit', saved => {
  const limit = Number(saved)
  return Number.isSafeInteger(limit) && limit > 0 ? limit : undefined
}, 0)

type OpenAction = { opened: (foreground: boolean) => void; retry: () => void; resolved?: () => boolean }
type OpenFile = Pick<Source, 'path' | 'root' | 'scope' | 'item'> & { version?: never; retrying?: boolean } & (
  | { from: 'files' | 'recent' | 'tab' } & OpenAction
  | { from: 'conflict' | 'diff'; location: Location } & OpenAction
  | { from: 'refresh' }
  | { from: 'resume' }
  | { from: 'navigation'; opened: () => void }
)

type Restore = { from: 'resume' } | { from: 'navigation' | 'tab'; retrying?: boolean } & OpenAction
type OpenOriginal = Location & {
  scope?: never
  version: SourceVersion
  failed: (reason: string) => void
} & (Restore | { from: 'diff'; lines?: string[]; retrying?: boolean } & OpenAction)

type OpenDiff = DiffTarget & {
  version?: never
  failed: (reason: string) => void
} & (
  | { from: 'changes' | 'review'; retrying?: boolean; order: DiffPage['order'] } & OpenAction
  | { from: 'context'; range: Expansion; retrying?: never }
  | { from: 'restoreContext'; bookmark: DiffBookmark; retrying?: never }
  | { filter?: ReviewFilter; bookmark?: DiffBookmark; dismiss?: () => void } & Restore
  | { from: 'refresh' }
)

function sameSides(a: Pick<Comparison, 'old' | 'new'>, b: Comparison) {
  return (['old', 'new'] as const).every(side => {
    const x = a[side], y = b[side]
    return x.source === y.source && x.path === y.path && x.mode === y.mode && x.id === y.id &&
      (x.source !== 'head' || x.commit === y.commit)
  })
}

export function useReadingPanes(
  root: string,
  recentVisible: Ref<boolean>,
  saved: { tabs: SavedTab[][]; active: number } | undefined,
  readingPath: (file: Pick<Source, 'root' | 'path'>) => string,
) {
  const notices = useNotices()
  const { t } = useI18n()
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
    const pending = shallowRef<OpenFile | OpenOriginal | OpenDiff>()
    const refreshed = shallowRef<ReadingPage>()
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

    function confirmRefresh(page: ReadingPage) {
      refreshed.value = page
      refreshTimer = window.setTimeout(() => { refreshed.value = undefined }, 800)
    }

    function open(request: OpenFile | OpenOriginal | OpenDiff) {
      const current = pending.value
      const key = tabKey(request)
      if (current?.from === request.from && tabKey(current) === key) {
        // A later choice changes the destination and retry, not the bytes in flight.
        Object.assign(current, request)
        return
      }
      cancel()
      // Use what is already in the pane before entering the authenticated read loop.
      if (request.from === 'navigation' || (request.version && request.from === 'diff')) {
        const tab = group.find(key)
        if (tab?.source.content) {
          if (request.scope && tab.source.scope) return restoreDiff(request, tab.source)
          group.activate(tab)
          return request.opened(target.value.group === group)
        }
      }
      if (request.version && request.from === 'diff' && request.lines) {
        const { root, path, version } = request
        const text = request.lines.join('')
        const content = { text, size: new TextEncoder().encode(text).length }
        group.show({ root, path, version, content })
        return request.opened(target.value.group === group)
      }
      pending.value = request
    }

    function restoreDiff(request: Extract<OpenDiff, Restore>, page: DiffPage) {
      const { bookmark, filter } = request
      const previous = page.order?.filter
      if (filter && (filter.query !== previous?.query || filter.prefix !== previous.prefix)) {
        page = { ...page, order: newReview(filter) }
      }
      const changed = bookmark && !sameSides(bookmark, page.content)
      let shown = bookmark?.shown
      if (bookmark) {
        if (!hasContext(page.content) || (shown !== 'all' && bookmark.old.id !== page.content.old.id)) shown = undefined
        const context = page.context && restoreContext(page.context.lines, shown)
        const position = changed && bookmark.position ? { ...bookmark.position, side: undefined } : bookmark.position
        page = { ...page, context, position }
      }
      if (request.from === 'resume') group.restore(page)
      else {
        group.show(page)
        request.opened(target.value.group === group)
      }
      // A reopened tab may have only the patch. It stays readable if the
      // optional context read fails, is cancelled or requires another login.
      if (bookmark && shown && !page.context) {
        const { root, repositoryPath, path, scope, failed } = request
        open({
          from: 'restoreContext', root, repositoryPath, path, scope, failed,
          bookmark: { ...bookmark, position: page.position },
        })
      }
      if (changed) notices.show(noticeKey, { message: 'git.diff.updated' })
    }

    function gitFailure(request: OpenDiff | OpenOriginal, reason: string, message = 'git.error.' + reason) {
      const key = tabKey(request)
      const path = readingPath(request)
      const label = () => tabLabel(request, t)
      const tab = group.find(key)
      if (request.from === 'resume') {
        if (tab) tab.loadError = message
        return
      }
      const page = tab?.source
      if (request.from === 'context' || request.from === 'restoreContext') {
        if (reason === 'readFailed' && page?.scope && page.content && !page.refreshError) page.refreshError = message
        else notices.show(noticeKey, { message, path, label })
        return
      }
      if (request.from === 'refresh') {
        if (page?.scope && page.content) page.refreshError = message
        return
      }
      notices.show(request.from === 'navigation' ? navigationKey : noticeKey, {
        path, label, message, resolved: request.resolved,
        retry: reason === 'gone' || reason === 'untrusted' ? undefined : request.retry,
      })
    }

    function denyGit(request: OpenDiff | OpenOriginal) {
      cancel()
      gitFailure(request, 'untrusted')
    }

    async function loadGit(request: OpenDiff | OpenOriginal, signal: AbortSignal) {
      const { root, path } = request
      const key = tabKey(request)
      const active = () => !signal.aborted && pending.value === request

      function fail(reason: string, fallback: string) {
        if (reason === 'unauthenticated') return session.expire()
        pending.value = undefined
        request.failed(reason)
        gitFailure(request, reason, reason === 'readFailed' ? fallback : undefined)
      }

      if (request.version) {
        const { version } = request
        const content = await readBlob({ root, path: version.repositoryPath }, version.blob, signal)
        if (!active()) return
        if (typeof content === 'string') return fail(content, 'git.diff.originalUnavailable')
        pending.value = undefined
        const tab = group.find(key)
        const source = tab && !tab.source.scope ? tab.source : undefined
        if (request.from === 'resume') return group.restore({ root, path, version, content })
        group.show({ root, path, version, content, position: source?.position })
        request.opened(target.value.group === group)
        return
      }

      const { scope, repositoryPath } = request
      const repo = { path: repositoryPath, root }
      if (request.from === 'context' || request.from === 'restoreContext') {
        const page = group.find(key)?.source
        if (!page?.scope || !page.content) return cancel()
        const result = await readBlob(repo, page.content.old.id!, signal)
        if (!active()) return
        if (typeof result === 'string') return fail(result, 'git.diff.originalUnavailable')
        pending.value = undefined
        const lines = originalLines(result.text)
        if (page.refreshError === 'git.diff.originalUnavailable') page.refreshError = undefined
        if (request.from === 'context') page.context = expand(lines, request.range)
        else {
          const { shown, position } = request.bookmark
          group.restore({ ...page, context: restoreContext(lines, shown), position })
        }
        return
      }

      const tab = group.find(key)
      const page = tab?.source.scope && tab.source.content ? tab.source : undefined
      const base = request.from === 'refresh' && page && expanded(page.context) ? page.content.old.id : undefined
      const response = await readDiff(repo, scope, path, signal, base)
      if (!active()) return
      if (typeof response === 'string') return fail(response, 'git.error.diffFailed')
      const { content: result, context } = response
      if (request.from !== 'refresh' && !('order' in request)) {
        pending.value = undefined
        return restoreDiff(request, { root, repositoryPath, scope, path, content: result })
      }

      const unchanged = page && page.content.kind === result.kind && sameSides(page.content, result)
      // A commit can change where an index entry opens without changing the patch.
      if (unchanged && page.content.old.commit !== result.old.commit) {
        page.content = { ...page.content, old: result.old }
      }
      if (request.from === 'refresh') {
        if (!page) return cancel()
        if (!unchanged) {
          page.context = refreshContext(page, result, context)
          page.content = result
          page.position = undefined
        }
        pending.value = undefined
        page.refreshError = undefined
        confirmRefresh(page)
        return
      }

      pending.value = undefined
      const { order } = request
      if (tab && page && unchanged) {
        page.order = order
        page.repositoryPath = repositoryPath
        page.refreshError = undefined
        group.activate(tab)
      } else {
        group.show({ root, repositoryPath, path, scope, order, content: result })
      }
      request.opened(target.value.group === group)
    }

    onLoginDismissed(() => { pending.value = undefined })

    watch([pending, () => session.state], async ([request, state], _, onCleanup) => {
      if (!request) return
      if (state === 'expired') return session.requestLogin()
      if (state !== 'authenticated' && state !== 'disabled') return

      const { path, from } = request
      const key = tabKey(request)
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      const { signal } = controller
      try {
        if (request.scope || request.version) return await loadGit(request, signal)

        const tab = group.find(key)
        const previous = tab && !tab.source.scope ? tab.source : undefined
        // A manual refresh must pick up edits that the weak ETag can miss.
        const cached = previous?.content
        const etag = (from === 'files' || from === 'recent') && cached && 'etag' in cached ? cached.etag : undefined
        const location = from === 'conflict' || from === 'diff' ? request.location : { root: request.root ?? root, path }
        const result = await readFile(location, signal, etag)
        if (signal.aborted || pending.value !== request) return
        if (result === 'unauthenticated') return session.expire()

        pending.value = undefined
        const content = result === 'notModified' ? cached! : result
        // Only an existing text preview needs protection against an unreadable replacement.
        const keepText = from === 'refresh' && cached && 'text' in cached
        if (typeof content !== 'string' && (!keepText || 'text' in content)) {
          if (previous && 'error' in content) previous.position = undefined
          if (from === 'resume') return group.restore({ root: request.root, path, content })
          if (from === 'refresh') {
            if (!previous) return
            previous.content = content
            previous.refreshError = undefined
            confirmRefresh(previous)
          } else {
            group.show({ content, root: request.root, path, item: request.item, position: previous?.position })
            request.opened(target.value.group === group)
          }
          return
        }

        const error = typeof content === 'string' ? content : content.error
        const message = fileError(error)
        if (previous) previous.refreshError = error
        if (from === 'resume') {
          if (tab) tab.loadError = message
          return
        }
        if (from === 'refresh') {
          notices.show(noticeKey, {
            path: readingPath(request), message, retry: () => open(request),
            resolved: () => group.find(key)?.source !== previous,
          })
        } else if (from === 'recent' && recentVisible.value) {
          recentFailure.value = { path, message }
        } else if (from === 'navigation') {
          notices.show(navigationKey, {
            path: readingPath(request), message, retry: () => open({ ...request, retrying: true }),
          })
        } else notices.show(noticeKey, {
          path: readingPath(request), message, retry: request.retry, resolved: request.resolved,
        })
      } catch (error) {
        if (!signal.aborted) throw error
      }
    })

    return proxyRefs({
      index, group, pending, opening, refreshed, recentFailure,
      open, denyGit, cancel, cancelOpening, cancelRecent, cancelNavigation,
    })
  }

  const visibleOpenings = computed(() => panes.flatMap(pane => {
    const request = pane.opening
    if (!request || (request.from === 'recent' && recentVisible.value)) return []
    return [{ pane, request, dismiss: 'dismiss' in request ? request.dismiss : pane.cancel }]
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

  function splitTab(pane: Pane, file: ReadingPage) {
    target.value = pane
    pane.cancel()
    pane.group.show(file)
  }

  function close(pane: Pane, tab: ReadingTab, mode: CloseTabs) {
    if (mode !== 'one' || (pane.pending && tabKey(pane.pending) === tabKey(tab.source))) pane.cancel()
    pane.group.close(tab, mode)
    if (!pane.group.active && other(pane).group.active) activate(other(pane))
  }

  return {
    panes, current, source, both, other, activate, select, close, splitTab, setLimit,
    visibleOpenings, recentReads, cancelRecent, cancelOpenings,
  }
}
