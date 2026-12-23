import { computed, onScopeDispose, proxyRefs, shallowRef, useId, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { checkDiskFile } from '../api/download'
import { readFile } from '../api/file'
import { readBlob, readDiff, readIndex } from '../api/git'
import { onLoginDismissed, session } from '../auth/session'
import { reportConnectionFailure } from '../connection'
import type { Location } from '../files/directory'
import { newReview, type ReviewFilter } from '../git/reviewOrder'
import { useNotices } from '../notices'
import { preference } from '../preferences'
import { fillContext, restoreBookmark, reusePatch } from '../reader/context'
import {
  fileError, tabLabel, type DiffBookmark, type DiffPage, type DiffTarget, type Expansion,
  type ReadingPage, type Source, type SourceVersion,
} from '../reader/reader'
import { waitForIdle, watchTarget } from '../updates'
import { applyFileRefresh } from './refresh'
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
} & (Restore & { tab?: symbol } | { from: 'diff'; lines?: string[]; retrying?: boolean } & OpenAction)

function originalContent(lines: string[]) {
  const text = lines.join('')
  return { text, size: new TextEncoder().encode(text).length }
}

type OpenDiff = DiffTarget & {
  version?: never
  failed: (reason: string) => void
} & (
  | { from: 'changes' | 'review'; retrying?: boolean; order: DiffPage['order'] } & OpenAction
  | { from: 'context'; page: DiffPage; range: Expansion; retrying?: never }
  | { from: 'restoreContext'; page: DiffPage; bookmark: DiffBookmark; retrying?: never }
  | { filter?: ReviewFilter; bookmark?: DiffBookmark; tab?: symbol; dismiss?: () => void } & Restore
)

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
    const recentFailure = shallowRef<{ path: string; message: string }>()

    const opening = computed(() => {
      const request = pending.value
      if (request && request.from !== 'resume') return request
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
      if (current?.from === request.from && tabKey(current) === key && current.version?.blob === request.version?.blob) {
        // A later choice changes the destination and retry, not the bytes in flight.
        Object.assign(current, request)
        return
      }
      cancel()
      // Use what is already in the pane before entering the authenticated read loop.
      if (request.from === 'navigation' || (request.version?.commit && request.from === 'diff')) {
        const tab = group.find(key, 'tab' in request ? request.tab : undefined)
        if (tab?.source.content) {
          if (request.scope && tab.source.scope) return restoreDiff(request, tab.source, request.bookmark, tab)
          group.activate(tab)
          return request.opened(target.value.group === group)
        }
        if (request.version?.commit && request.from === 'diff' && request.lines) {
          const { root, path, version, lines } = request
          const position = tab && !tab.source.scope ? tab.source.position : undefined
          group.show({ root, path, version, content: originalContent(lines), position })
          return request.opened(target.value.group === group)
        }
      }
      pending.value = request
    }

    function restoreDiff(
      request: Extract<OpenDiff, Restore | OpenAction>, page: DiffPage, bookmark?: DiffBookmark, tab?: ReadingTab,
    ) {
      const filter = 'filter' in request ? request.filter : undefined
      const previous = page.order?.filter
      if (filter && (filter.query !== previous?.query || filter.prefix !== previous.prefix)) {
        page.order = newReview(filter)
      }
      const restored = restoreBookmark(page, bookmark)
      if (request.from === 'resume') group.restore(page)
      else {
        if (tab) group.activate(tab)
        else group.show(page)
        request.opened(target.value.group === group)
      }
      // A reopened tab may have only the patch. It stays readable if the
      // optional context read fails, is cancelled or requires another login.
      const source = group.active?.source
      if (restored.missing && source?.scope && source.content) {
        const { root, repositoryPath, path, scope, failed } = request
        open({ from: 'restoreContext', root, repositoryPath, path, scope, failed, page: source, bookmark: restored.missing })
      }
      if (restored.changed) notices.show(noticeKey, { message: 'git.diff.updated' })
    }

    function gitFailure(request: OpenDiff | OpenOriginal, reason: string, message = 'git.error.' + reason) {
      if (reason === 'gone' && request.version) message = 'git.error.indexGone'
      const path = readingPath(request)
      const label = () => tabLabel(request, t)
      if (request.from === 'resume') {
        const tab = group.find(tabKey(request))
        if (tab) tab.loadError = message
        return
      }
      if (request.from === 'context' || request.from === 'restoreContext') {
        if (reason === 'readFailed' && !request.page.refreshError) request.page.refreshError = 'originalUnavailable'
        else notices.show(noticeKey, { message, path, label })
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

    // A Diff supplies the exact object. The index decides only whether
    // that version can follow the path or needs its own paused tab.
    async function readOriginal(request: OpenOriginal, signal: AbortSignal) {
      const { root, path, version } = request
      const repo = { root, path: version.repositoryPath }
      const wanted = request.from === 'diff' || version.commit ? version.blob : undefined
      const key = tabKey(request)
      const cached = wanted && group.tabs.find(({ source }) =>
        !source.scope && source.content && source.version?.blob === wanted && tabKey(source) === key)?.source
      const lines = request.from === 'diff' ? request.lines : undefined
      const local = cached && !cached.scope ? cached.content : lines && originalContent(lines)
      const [entry, original] = await Promise.all([
        version.commit ? undefined : readIndex(repo, path, signal),
        local ?? (wanted ? readBlob(repo, wanted, signal) : undefined),
      ])
      if (signal.aborted) return
      if (entry === 'unauthenticated' || original === 'unauthenticated') return 'unauthenticated'
      if (typeof entry === 'string') return entry
      if (typeof original === 'string') return original === 'readFailed' ? 'originalUnavailable' : original
      const blob = wanted ?? entry?.id
      if (!blob) return 'gone'
      const content = original ?? await readBlob(repo, blob, signal)
      if (typeof content === 'string') return content
      const page: Source = { root, path, version: { ...version, blob }, content }
      if (entry) {
        page.elapsedMs = entry.elapsedMs
        if (entry.id === blob) page.updated = Date.now()
        else {
          page.paused = true
          page.changed = true
          if (!entry.id) page.refreshError = 'gone'
        }
      }
      return page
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
        const result = await readOriginal(request, signal)
        if (!active() || !result) return
        if (result === 'originalUnavailable') return fail('readFailed', 'git.diff.originalUnavailable')
        if (typeof result === 'string') return fail(result, 'git.error.indexFailed')
        pending.value = undefined
        if (request.from === 'resume') return group.restore(result)
        const paused = result.paused && group.tabs.find(({ source, refreshing }) =>
          source.paused && !refreshing && !source.scope && source.version?.blob === result.version?.blob && tabKey(source) === key)
        if (paused && !paused.source.scope) {
          paused.source.changed = true
          paused.source.refreshError = result.refreshError
          group.activate(paused)
        } else {
          const tab = result.paused ? undefined : group.find(key)
          if (tab && !tab.source.scope) result.position = tab.source.position
          group.show(result)
        }
        return request.opened(target.value.group === group)
      }

      const { scope, repositoryPath } = request
      const repo = { path: repositoryPath, root }
      if (request.from === 'context' || request.from === 'restoreContext') {
        const { page } = request
        const { content } = page
        const result = await readBlob(repo, content.old.id!, signal)
        if (!active()) return
        if (page !== group.active?.source || page.content !== content) return cancel()
        if (typeof result === 'string') return fail(result, 'git.diff.originalUnavailable')
        pending.value = undefined
        if (page.refreshError === 'originalUnavailable') page.refreshError = undefined
        fillContext(page, result.text, request)
        return
      }

      const tab = group.find(key)
      const diff = tab?.source.scope ? tab.source : undefined
      const page = diff?.content ? diff : undefined
      const previous = page?.content
      const response = await readDiff(repo, scope, path, signal, { knownVersion: previous?.version })
      if (!active()) return
      if (typeof response === 'string') return fail(response, 'git.error.diffFailed')
      const result = 'same' in response ? previous : response.content
      if (!result) return fail('unavailable', 'git.error.diffFailed')
      pending.value = undefined
      const timing = { updated: Date.now(), elapsedMs: response.elapsedMs }
      const next = { root, repositoryPath, scope, path, content: result, ...timing }
      if (!('order' in request)) return restoreDiff(request, next, request.bookmark)
      const { order } = request
      // Reopening an unloaded tab from the list keeps its bookmark but uses the new review order.
      if (diff && !diff.content) {
        return restoreDiff(request, { ...next, order }, diff.bookmark)
      }
      if (tab && page && group.find(key) === tab && reusePatch(page, result)) {
        Object.assign(page, timing, { order, repositoryPath, changed: false, refreshError: undefined })
        group.activate(tab)
      } else {
        group.show({ ...next, order })
      }
      request.opened(target.value.group === group)
    }

    onLoginDismissed(() => { pending.value = undefined })

    // Abort and restart a same-target opening around an explicit refresh. Neither
    // a late patch nor a late "gone" may supersede the user's newer read.
    function refreshingGitTab() {
      const request = pending.value
      if (!request?.scope && !request?.version) return false
      const tab = 'page' in request ? group.active : group.find(tabKey(request))
      return !!tab?.refreshing
    }

    watch([pending, () => session.state, refreshingGitTab], async ([request, state, refreshing], _, onCleanup) => {
      if (!request) return
      if (refreshing) {
        if ('page' in request) cancel()
        return
      }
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
      open, watchFile, denyGit, cancel, cancelOpening, cancelRecent, cancelNavigation,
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
    const closingRead = request && ('page' in request
      ? request.page === tab.source : pane.group.find(tabKey(request)) === tab)
    if (mode !== 'one' || closingRead) pane.cancel()
    pane.group.close(tab, mode)
    if (!pane.group.active && other(pane).group.active) activate(other(pane))
  }

  return {
    panes, current, source, both, other, activate, select, close, splitTab, setLimit,
    visibleOpenings, recentReads, cancelRecent, cancelOpenings,
  }
}
