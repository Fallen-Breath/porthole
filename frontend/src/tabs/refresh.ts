import { computed, nextTick, onScopeDispose, watch, type Ref } from 'vue'

import { readFileState } from '../api/file'
import { readBlob, readDiff, readIndex } from '../api/git'
import { lastStatus, onLoginDismissed, session } from '../auth/session'
import { foreground, reportConnectionFailure } from '../connection'
import type { Location } from '../files/directory'
import { pollGit } from '../git/refresh'
import { useNotices } from '../notices'
import { autoRefreshEnabled } from '../preferences'
import { encodingFor, rememberEncoding } from '../preferences/encodings'
import { contextSide, refreshDiff, updateOriginal } from '../reader/context'
import { views } from '../reader/loadViews'
import {
  canRefresh, isIndexPage, readsFull, showLineNumbers, type DiffPage, type DiskAction, type IndexPage,
  type ReadingPage, type Source,
} from '../reader/reader'
import type { SegmentAppend } from '../reader/segments/window'
import { waitForIdle, watchTarget } from '../updates'
import { diskChanged, diskContent, manualEncoding, readDisk, setReadError, type TabPosition } from './disk'
import type { useReadingPanes } from './panes'
import { tabKey, type ReadingTab } from './tabs'

type Pane = ReturnType<typeof useReadingPanes>['panes'][number]
type DiskResult = Awaited<ReturnType<typeof readUpdate>>

interface TabViews {
  position: TabPosition
  reader: (id: symbol) => {
    interacting: boolean
    atEnd(): boolean
    appendTail?(update: SegmentAppend): boolean
  } | undefined
}

async function readUpdate(
  location: Location, tab: ReadingTab, file: Source, tabs: TabViews, signal: AbortSignal,
  action?: DiskAction, allowLongScan = false,
) {
  const content = diskContent(file)
  const encoding = () => typeof action === 'object' ? action.encoding : encodingFor(location)
  const changed = !!action || !!file.changed
  const position = () => tabs.position(tab)
  const progress = readsFull(action) ? (percent: number) => {
    if (!signal.aborted) tab.fullProgress = percent
  } : undefined

  const reader = () => tabs.reader(tab.id)
  const busy = () => !!reader()?.interacting
  function tailContent() {
    if (!content || 'error' in content || (action && action !== 'normal')) return
    if (manualEncoding(content) === encoding() && reader()?.atEnd()) return content
  }
  for (;;) {
    const tail = tailContent()
    const result = tail
      ? await views.value!.readLatest(location, tail, signal, { changed, allowLongScan })
      : await readDisk(location, signal, encoding, position, { cached: changed ? undefined : content, allowLongScan, progress })
    if (result === 'unauthenticated') return result
    if (action && !signal.aborted && busy()) await waitForIdle(busy, signal)
    signal.throwIfAborted()
    // The other pane can change the encoding while a tail read is in flight.
    if (tail && manualEncoding(tail) !== encoding()) continue
    // Whole files cover both positions. For a window, use the location
    // the reader needs now, even if the user scrolled during the request.
    if (typeof result === 'string' || 'bytes' in result || 'error' in result || tail === tailContent()) return result
  }
}

function watchFile(
  root: string, pane: Pane, file: Source, tabs: TabViews,
  apply: (tab: ReadingTab, file: Source, result: DiskResult) => void | 'retry',
) {
  const target = { kind: 'file' as const, root: file.root ?? root, path: file.path }
  const key = tabKey(file)
  const tab = pane.group.active!
  const busy = () => !!tab.refreshing || (!!pane.pending && tabKey(pane.pending) === key) ||
    !!tabs.reader(tab.id)?.interacting
  return watchTarget(target, async (event, signal) => {
    if (event.type === 'error') {
      setReadError(file, 'invalidPath')
      return
    }
    // A shared subscription may already be ready while the second pane is mounting.
    if (event.type === 'ready') await nextTick()
    let retried = false
    while (!signal.aborted) {
      if (busy()) {
        await waitForIdle(busy, signal)
        continue
      }
      // Revalidate on subscribe and reconnect. A write notification can be
      // the only evidence of an equal-length edit within one timestamp tick.
      if (event.type === 'changed') file.changed = true
      let superseded = false
      const stop = watch(busy, () => { superseded = true }, { once: true })
      const result = await (file.paused
        ? readFileState(target, signal)
        : readUpdate(target, tab, file, tabs, signal)).finally(stop)
      if (signal.aborted) return
      if (result === 'unauthenticated') return session.expire()
      // The user read can itself be cancelled without leaving this tab.
      if (superseded) continue
      if (!retried && (result === 'connection' || result === 'unavailable')) {
        retried = true
        reportConnectionFailure()
        await new Promise(resolve => setTimeout(resolve, 2000))
        continue
      }
      if (typeof result === 'object' && 'current' in result) {
        const content = diskContent(file)
        if (content && diskChanged(content, result.current)) file.changed = true
        // A successful check resolves a missing path but cannot prove
        // a previously rejected version can now be read in full.
        const ordinary = !file.retryRead || file.retryRead === 'normal'
        if (file.refreshError === 'notFound' ||
          (ordinary && file.refreshError !== 'scanLimitExceeded' && file.refreshError !== 'binary')) setReadError(file)
        return
      }
      if (apply(tab, file, result) !== 'retry') return
    }
  })
}

type ReadFailed = (reason: string) => void
type GitPage = DiffPage | IndexPage

async function updateIndex(page: IndexPage, signal: AbortSignal, automatic: boolean) {
  const { root, path, version } = page
  const repo = { root, path: version.repositoryPath }
  const priority = automatic ? 'low' : 'auto'
  const entry = await readIndex(repo, path, signal, priority)
  if (signal.aborted) return
  if (typeof entry === 'string') return entry
  page.elapsedMs = entry.elapsedMs
  if (!entry.id) return 'gone'
  if (automatic && page.paused) {
    page.changed = entry.id !== version.blob
    page.refreshError = undefined
    return
  }
  if (entry.id !== version.blob) {
    // A binary or oversized blob won't become readable by downloading it again.
    if (automatic && entry.id === page.unsupportedBlob) return 'unsupported'
    const content = await readBlob(repo, entry.id, signal, priority)
    if (signal.aborted) return
    if (content === 'unsupported') page.unsupportedBlob = entry.id
    if (typeof content === 'string') return content
    page.content = content
    page.version = { ...version, blob: entry.id }
  }
  page.updated = Date.now()
  page.changed = false
  page.refreshError = undefined
}

async function updateDiff(page: DiffPage, signal: AbortSignal, automatic: boolean) {
  const { root, repositoryPath: path, scope, content } = page
  const { version: knownVersion, ignoreWhitespace } = content
  const checkOnly = automatic && page.paused
  const result = await readDiff(
    { root, path }, scope, page.path, signal,
    checkOnly && knownVersion
      ? { knownVersion, ignoreWhitespace, checkOnly: true }
      : { knownVersion, ignoreWhitespace, contextBase: page.context ? contextSide(content).id : undefined },
    automatic ? 'low' : 'auto',
  )
  if (signal.aborted) return
  if (typeof result === 'string') return result
  page.elapsedMs = result.elapsedMs
  if ('gone' in result) return 'gone'
  if ('same' in result && !result.same) {
    page.changed = true
    page.refreshError = undefined
    return
  }
  // A disk entry above the read limit has no version we can keep checking while paused.
  if (page.paused && 'content' in result && !result.content.version) {
    page.refreshError = 'tooLarge'
    page.changed = true
    return
  }
  if (!checkOnly) page.updated = Date.now()
  if ('content' in result) refreshDiff(page, result.content, result.context)
  else {
    if (!checkOnly) updateOriginal(page, result.oldCommit)
    page.changed = false
    if (page.refreshError !== 'originalUnavailable' || !automatic) page.refreshError = undefined
  }
}

function queryError(reason: string) {
  // The query worked. Keep checking the path for a readable replacement.
  if (reason !== 'gone' && reason !== 'unsupported') return reason
}

async function updateGit(page: GitPage, signal: AbortSignal, automatic: boolean, failed: ReadFailed) {
  const error = page.scope ? await updateDiff(page, signal, automatic) : await updateIndex(page, signal, automatic)
  if (signal.aborted || !error) return
  if (error === 'unauthenticated') return error
  failed(error)
  page.refreshError = error
  const failure = queryError(error)
  if (!failure) page.changed = true
  return failure
}

function followGitPage(pane: Pane, enabled: (page: GitPage) => boolean, failed: ReadFailed) {
  const target = computed(() => {
    const page = pane.group.active?.source
    if (page?.content && (page.scope || isIndexPage(page))) return page
  })
  const allowed = () => {
    const page = target.value
    return !!page && !(page.paused && page.changed) && enabled(page) && foreground.value && !lastStatus.value?.error
  }
  const busy = () => pane.group.active?.refreshing ? 'refresh' : pane.pending ? 'open' : undefined
  const inputs = [target, allowed, busy, () => target.value?.paused] as const
  watch(inputs, ([page, active, reading, paused], [previous, wasActive, wasReading], cleanup) => {
    if (!page || !active || reading) return
    // Only a manual refresh just completed on this page can supply a failure
    // for the next retry. Reopening a tab or filling a gap is not a failed check.
    const manual = page === previous && wasReading === 'refresh'
    const resume = page === previous && !wasReading && (!wasActive || !paused)
    const reason = page.refreshError
    const last = manual && reason
      ? { elapsedMs: page.elapsedMs, error: queryError(reason) }
      : resume || reason ? undefined : page
    cleanup(pollGit(3000, last, async signal => {
      const error = await updateGit(page, signal, true, failed)
      if (error === 'unauthenticated') session.expire()
      return { elapsedMs: page.elapsedMs, error }
    }))
  })
}

export function useTabRefresh(
  root: string, panes: Pane[], visible: (pane: Pane) => boolean,
  readers: TabViews, gitReady: Ref<boolean>, trusted: (page: GitPage) => boolean, failed: ReadFailed,
) {
  const notices = useNotices()

  function applyFileRefresh(tab: ReadingTab, file: Source, result: DiskResult, action?: DiskAction): void | 'retry' {
    if (result === 'unchanged') return setReadError(file)
    if (typeof result === 'string') return setReadError(file, result, action)
    const previous = file.content
    // Keep the readable version if its replacement cannot be displayed.
    if (typeof action !== 'object' && 'error' in result && previous && !('error' in previous)) {
      return setReadError(file, result.error, action)
    }
    if ('error' in result) file.position = undefined
    if ('previous' in result) {
      // A jump or a window change may have replaced the last piece in flight.
      if (!readers.reader(tab.id)?.appendTail?.(result)) return 'retry'
    } else file.content = result
    file.changed = false
    setReadError(file)

    if (action && action !== 'normal') return
    if (!showLineNumbers.value || !('window' in result) || result.window.start) return
    const hadLineNumbers = previous && ('window' in previous ? !!previous.window.start : 'text' in previous)
    if (hadLineNumbers && panes.some(pane => pane.group.active?.source === file && visible(pane))) {
      notices.show('lineNumbersHidden', { message: 'reader.segment.lineNumbersHidden' })
    }
  }

  // A manual refresh belongs to its tab, even when another tab becomes visible.
  const requests = new Map<ReadingTab, {
    page: Source | DiffPage
    controller: AbortController
    action: DiskAction
    allowLongScan: boolean
  }>()

  function cancel(tab: ReadingTab) {
    requests.get(tab)?.controller.abort()
    requests.delete(tab)
    tab.refreshing = false
    tab.fullProgress = undefined
  }

  function stop() {
    for (const tab of requests.keys()) cancel(tab)
  }

  async function run(tab: ReadingTab, page: Source | DiffPage, action: DiskAction, allowLongScan: boolean) {
    const controller = new AbortController()
    const { signal } = controller
    requests.set(tab, { page, controller, action, allowLongScan })
    if (readsFull(action)) tab.fullProgress = null
    if (session.state === 'expired') return session.requestLogin()
    if (session.state !== 'authenticated' && session.state !== 'disabled') return
    try {
      if (page.scope || isIndexPage(page)) {
        const error = await updateGit(page, signal, false, failed)
        if (signal.aborted) return
        if (error === 'unauthenticated') return session.expire()
      } else {
        const location = { root: page.root ?? root, path: page.path }
        const result = await readUpdate(location, tab, page, readers, signal, action, allowLongScan)
        if (signal.aborted || tab.source !== page) return
        if (result === 'unauthenticated') return session.expire()
        if (applyFileRefresh(tab, page, result, action) === 'retry') return void run(tab, page, action, allowLongScan)
        if (typeof action === 'object' && typeof result !== 'string') rememberEncoding(location, action.encoding)
        if (action === 'fullAndPause' && !page.refreshError) page.paused = true
      }
      requests.delete(tab)
      tab.refreshing = false
      tab.fullProgress = undefined
      if (!page.refreshError) {
        window.clearTimeout(tab.refreshConfirmation)
        tab.refreshConfirmation = window.setTimeout(() => { tab.refreshConfirmation = undefined }, 800)
      }
    } catch (error) {
      if (!signal.aborted) throw error
    }
  }

  function available(page: ReadingPage) {
    if (!page.content || !canRefresh(page)) return
    if ((page.scope || isIndexPage(page)) && !trusted(page)) return
    return page
  }

  const tabs = () => panes.flatMap(pane => pane.group.tabs)
  watch(() => tabs().map(tab => tab.refreshing && available(tab.source)), pages => {
    for (const [tab, { page }] of requests) {
      if (!pages.includes(page)) cancel(tab)
    }
  })
  watch(() => session.state, () => {
    for (const [tab, { page, controller, action, allowLongScan }] of requests) {
      controller.abort()
      void run(tab, page, action, allowLongScan)
    }
  })
  onLoginDismissed(stop)
  onScopeDispose(stop)

  for (const pane of panes) {
    const watched = computed(() => {
      if (!autoRefreshEnabled('files') || !visible(pane)) return
      const page = pane.group.active?.source
      if (page?.content && !page.scope && !page.version) return page
    })
    watch([watched, () => watched.value?.paused], ([file], _, cleanup) => {
      if (file) cleanup(watchFile(root, pane, file, readers, applyFileRefresh))
    }, { immediate: true })

    followGitPage(pane, page => autoRefreshEnabled('git') && visible(pane) && gitReady.value && trusted(page), failed)
  }

  function refresh(tab: ReadingTab, action?: DiskAction, allowLongScan = false) {
    const page = available(tab.source)
    if (!page || tab.refreshing) return
    // Keep the requested behavior through reauthentication. Only
    // explicit full reads change the tab's pause setting.
    const following = !page.paused && autoRefreshEnabled('files')
    if (!action && !following && !page.scope && page.content && 'fullRead' in page.content && page.content.fullRead) {
      action = 'full'
    }
    if (readsFull(action)) action = following ? 'fullAndPause' : 'full'
    tab.refreshing = true
    void run(tab, page, action ?? 'normal', allowLongScan)
  }

  function retry(tab: ReadingTab) {
    const page = tab.source
    if (page.scope) return refresh(tab)
    refresh(tab, page.retryRead, page.refreshError === 'scanLimitExceeded')
  }

  return { refresh, retry, cancel }
}
