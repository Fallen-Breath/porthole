import { computed, onScopeDispose, proxyRefs, shallowRef, useId, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { checkDiskFile } from '../api/download'
import { readFile } from '../api/file'
import { readBlob, readDiff } from '../api/git'
import { onLoginDismissed, session } from '../auth/session'
import { reportConnectionFailure } from '../connection'
import type { Location } from '../files/directory'
import { newReview, type ReviewFilter } from '../git/reviewOrder'
import { useNotices } from '../notices'
import { preference } from '../preferences'
import { expanded, fillContext, refreshDiff, restoreBookmark, reusePatch } from '../reader/context'
import {
  fileError, tabLabel, type DiffBookmark, type DiffPage, type DiffTarget, type Expansion,
  type ReadingPage, type Source, type SourceVersion,
} from '../reader/reader'
import { waitForIdle, watchTarget } from '../updates'
import { tabKey, useTabGroups, type CloseTabs, type ReadingTab, type SavedTab, type TabGroup } from './tabs'

export const tabLimit = preference('porthole.reader.tabLimit', saved => {
  const limit = Number(saved)
  return Number.isSafeInteger(limit) && limit > 0 ? limit : undefined
}, 0)

type OpenAction = { opened: (foreground: boolean) => void; retry: () => void; resolved?: () => boolean }
type OpenFile = Pick<Source, 'path' | 'root' | 'scope' | 'item'> & { version?: never; retrying?: boolean } & (
  | { from: 'files' | 'recent' | 'tab' } & OpenAction
  | { from: 'conflict' | 'diff'; location: Location } & OpenAction
  | { from: 'resume' }
  | { from: 'navigation'; tab?: symbol; opened: () => void }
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

function applyFileRefresh(file: Source, result: Exclude<Awaited<ReturnType<typeof readFile>>, 'unauthenticated'>) {
  if (result === 'notModified') {
    file.refreshError = undefined
  } else if (typeof result === 'string') {
    file.refreshError = result
  } else if ('error' in result && file.content && 'text' in file.content) {
    // Keep the readable version if its replacement cannot be displayed.
    file.refreshError = result.error
  } else {
    if ('error' in result) file.position = undefined
    file.content = result
    file.changed = false
    file.refreshError = undefined
  }
}

function confirmRefresh(tab: ReadingTab) {
  window.clearTimeout(tab.refreshConfirmation)
  tab.refreshConfirmation = window.setTimeout(() => { tab.refreshConfirmation = undefined }, 800)
}

// An explicit refresh belongs to its tab, even when another tab becomes visible.
function useFileRefresh(root: string, group: TabGroup) {
  const requests = new Map<ReadingTab, { file: Source; controller: AbortController }>()

  function cancel(tab: ReadingTab) {
    requests.get(tab)?.controller.abort()
    requests.delete(tab)
    tab.refreshing = false
  }

  function stop() {
    for (const tab of requests.keys()) cancel(tab)
  }

  async function run(tab: ReadingTab, file: Source) {
    const controller = new AbortController()
    const { signal } = controller
    requests.set(tab, { file, controller })
    if (session.state === 'expired') return session.requestLogin()
    if (session.state !== 'authenticated' && session.state !== 'disabled') return
    try {
      const result = await readFile({ root: file.root ?? root, path: file.path }, signal)
      if (signal.aborted || tab.source !== file) return
      if (result === 'unauthenticated') return session.expire()
      requests.delete(tab)
      tab.refreshing = false
      applyFileRefresh(file, result)
      if (!file.refreshError) confirmRefresh(tab)
    } catch (error) {
      if (!signal.aborted) throw error
    }
  }

  watch(() => group.tabs.map(tab => tab.source), pages => {
    for (const [tab, { file }] of requests) {
      if (!pages.includes(file)) cancel(tab)
    }
  })
  watch(() => session.state, () => {
    for (const [tab, { file, controller }] of requests) {
      controller.abort()
      void run(tab, file)
    }
  })
  onLoginDismissed(stop)
  onScopeDispose(stop)

  return function refresh(tab: ReadingTab) {
    const file = tab.source
    if (file.scope || file.version || !file.content || tab.refreshing) return
    tab.refreshing = true
    void run(tab, file)
  }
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
    const refreshFile = useFileRefresh(root, group)
    const noticeKey = 'open-file-' + useId()
    const navigationKey = noticeKey + '-navigation'
    const pending = shallowRef<OpenFile | OpenOriginal | OpenDiff>()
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
      pending.value = undefined
      recentFailure.value = undefined
      notices.close(noticeKey)
      notices.close(navigationKey)
    }
    onScopeDispose(cancel)

    function watchFile(file: Source) {
      const target = { kind: 'file' as const, root: file.root ?? root, path: file.path }
      const key = tabKey(file)
      const busy = () => !!group.active?.refreshing || (!!pending.value && tabKey(pending.value) === key)
      return watchTarget(target, async (event, signal) => {
        if (event.type === 'error') {
          file.refreshError = 'invalidPath'
          return
        }
        let retried = false
        while (!signal.aborted) {
          if (busy()) {
            await waitForIdle(busy, signal)
            continue
          }
          // Revalidate on subscribe and reconnect. A write notification can be
          // the only evidence of an equal-length edit within one timestamp tick.
          if (event.type === 'changed') file.changed = true
          const cached = file.content
          const tag = cached && 'etag' in cached ? cached.etag : undefined
          let superseded = false
          const stop = watch(busy, () => { superseded = true }, { once: true })
          const result = await (file.paused
            ? checkDiskFile(target, signal)
            : readFile(target, signal, file.changed ? undefined : tag)).finally(stop)
          if (signal.aborted) return
          if (result === 'unauthenticated') return session.expire()
          // The user read can itself be cancelled without leaving this tab.
          if (superseded) continue
          const offline = result === 'connection' || result === 'unavailable'
          if (!retried && (offline || result === 'changed')) {
            retried = true
            if (offline) reportConnectionFailure()
            await new Promise(resolve => setTimeout(resolve, offline ? 2000 : 250))
            continue
          }
          if (typeof result === 'object' && 'url' in result) {
            if (result.etag !== tag) file.changed = true
            if (file.refreshError !== 'tooLarge' && file.refreshError !== 'binary' && file.refreshError !== 'encoding') {
              file.refreshError = undefined
            }
            return
          }
          return applyFileRefresh(file, result)
        }
      })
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
        const tab = group.find(key, 'tab' in request ? request.tab : undefined)
        if (tab?.source.content) {
          if (request.scope && tab.source.scope) return restoreDiff(request, tab.source, request.bookmark)
          group.activate(tab)
          return request.opened(target.value.group === group)
        }
        if (request.version && request.from === 'diff' && request.lines) {
          const { root, path, version } = request
          const text = request.lines.join('')
          const content = { text, size: new TextEncoder().encode(text).length }
          const position = tab && !tab.source.scope ? tab.source.position : undefined
          group.show({ root, path, version, content, position })
          return request.opened(target.value.group === group)
        }
      }
      pending.value = request
    }

    function restoreDiff(request: Extract<OpenDiff, Restore | OpenAction>, page: DiffPage, bookmark?: DiffBookmark) {
      const filter = 'filter' in request ? request.filter : undefined
      const previous = page.order?.filter
      if (filter && (filter.query !== previous?.query || filter.prefix !== previous.prefix)) {
        page = { ...page, order: newReview(filter) }
      }
      const restored = restoreBookmark(page, bookmark)
      if (request.from === 'resume') group.restore(restored.page)
      else {
        group.show(restored.page)
        request.opened(target.value.group === group)
      }
      // A reopened tab may have only the patch. It stays readable if the
      // optional context read fails, is cancelled or requires another login.
      if (restored.missing) {
        const { root, repositoryPath, path, scope, failed } = request
        open({ from: 'restoreContext', root, repositoryPath, path, scope, failed, bookmark: restored.missing })
      }
      if (restored.changed) notices.show(noticeKey, { message: 'git.diff.updated' })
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
        // Access is shown separately and can be restored before the next refresh.
        if (page?.scope && page.content) page.refreshError = reason === 'untrusted' ? 'common.refreshFailed' : message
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
        if (page.refreshError === 'git.diff.originalUnavailable') page.refreshError = undefined
        fillContext(page, result.text, request)
        return
      }

      const tab = group.find(key)
      const diff = tab?.source.scope ? tab.source : undefined
      const page = diff?.content ? diff : undefined
      const previous = page?.content
      const response = await readDiff(repo, scope, path, signal, {
        knownVersion: previous?.version,
        contextBase: request.from === 'refresh' && expanded(page?.context) ? previous?.old.id : undefined,
      })
      if (!active()) return
      if (typeof response === 'string') return fail(response, 'git.error.diffFailed')
      const result = 'same' in response ? previous : response.content
      if (!result) return fail('unavailable', 'git.error.diffFailed')
      if (request.from !== 'refresh' && !('order' in request)) {
        pending.value = undefined
        return restoreDiff(request, { root, repositoryPath, scope, path, content: result }, request.bookmark)
      }

      if (request.from === 'refresh') {
        if (!tab || !page) return cancel()
        refreshDiff(page, result, 'context' in response ? response.context : undefined)
        pending.value = undefined
        confirmRefresh(tab)
        return
      }

      pending.value = undefined
      const { order } = request
      // Reopening an unloaded tab from the list keeps its bookmark but uses the new review order.
      if (diff && !diff.content) {
        return restoreDiff(request, { root, repositoryPath, path, scope, order, content: result }, diff.bookmark)
      }
      if (tab && page && reusePatch(page, result)) {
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
        const cached = previous?.content
        const alreadyRefreshing = tab?.refreshing
        const reuse = (from === 'files' || from === 'recent') && !previous?.changed && !alreadyRefreshing
        const etag = reuse && cached && 'etag' in cached ? cached.etag : undefined
        const location = from === 'conflict' || from === 'diff' ? request.location : { root: request.root ?? root, path }
        const result = await readFile(location, signal, etag)
        // If a later refresh is reading the same tab, let it supply the new contents.
        if (!signal.aborted && !alreadyRefreshing && tab?.refreshing) {
          await waitForIdle(() => !!tab.refreshing, signal)
        }
        if (signal.aborted || pending.value !== request) return
        if (result === 'unauthenticated') return session.expire()

        pending.value = undefined
        const destination = group.find(key)?.source
        const newer = !alreadyRefreshing && previous === destination && previous?.content !== cached
          ? previous?.content : undefined
        const content = newer ?? (result === 'notModified' ? cached! : result)
        if (typeof content !== 'string') {
          if (from === 'resume') return group.restore({ root: request.root, path, content })
          const position = 'error' in content || destination?.scope ? undefined : destination?.position
          group.show({ content, root: request.root, path, item: request.item, position })
          request.opened(target.value.group === group)
          return
        }

        const message = fileError(content)
        if (previous && !previous.paused) previous.refreshError = content
        if (from === 'resume') {
          if (tab) tab.loadError = message
          return
        }
        if (from === 'recent' && recentVisible.value) {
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
      index, group, pending, opening, recentFailure,
      open, refreshFile, watchFile, denyGit, cancel, cancelOpening, cancelRecent, cancelNavigation,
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
    const request = pane.pending
    if (mode !== 'one' || (request && pane.group.find(tabKey(request)) === tab)) pane.cancel()
    pane.group.close(tab, mode)
    if (!pane.group.active && other(pane).group.active) activate(other(pane))
  }

  return {
    panes, current, source, both, other, activate, select, close, splitTab, setLimit,
    visibleOpenings, recentReads, cancelRecent, cancelOpenings,
  }
}
