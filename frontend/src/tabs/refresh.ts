import { computed, onScopeDispose, watch, type Ref } from 'vue'

import { checkDiskFile } from '../api/download'
import { readFile } from '../api/file'
import { readBlob, readDiff, readIndex } from '../api/git'
import { lastStatus, onLoginDismissed, session } from '../auth/session'
import { foreground, reportConnectionFailure } from '../connection'
import { pollGit } from '../git/refresh'
import { autoRefreshEnabled } from '../preferences'
import { encodingFor } from '../preferences/encodings'
import { contextSide, refreshDiff, updateOriginal } from '../reader/context'
import { canRefresh, isIndexPage, type DiffPage, type IndexPage, type ReadingPage, type Source } from '../reader/reader'
import { waitForIdle, watchTarget } from '../updates'
import type { useReadingPanes } from './panes'
import { tabKey, type ReadingTab } from './tabs'

type Pane = ReturnType<typeof useReadingPanes>['panes'][number]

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

function watchFile(root: string, pane: Pane, file: Source) {
  const target = { kind: 'file' as const, root: file.root ?? root, path: file.path }
  const key = tabKey(file)
  const busy = () => !!pane.group.active?.refreshing || (!!pane.pending && tabKey(pane.pending) === key)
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
      const content = cached && 'etag' in cached ? cached : undefined
      let superseded = false
      const stop = watch(busy, () => { superseded = true }, { once: true })
      const result = await (file.paused
        ? checkDiskFile(target, signal)
        : readFile(target, signal, encodingFor(target), file.changed ? undefined : content)).finally(stop)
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
        if (content && result.etag !== content.etag) file.changed = true
        if (file.refreshError !== 'tooLarge' && file.refreshError !== 'binary') {
          file.refreshError = undefined
        }
        return
      }
      return applyFileRefresh(file, result)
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
  gitReady: Ref<boolean>, trusted: (page: GitPage) => boolean, failed: ReadFailed,
) {
  // A manual refresh belongs to its tab, even when another tab becomes visible.
  const requests = new Map<ReadingTab, { page: Source | DiffPage; controller: AbortController }>()

  function cancel(tab: ReadingTab) {
    requests.get(tab)?.controller.abort()
    requests.delete(tab)
    tab.refreshing = false
  }

  function stop() {
    for (const tab of requests.keys()) cancel(tab)
  }

  async function run(tab: ReadingTab, page: Source | DiffPage) {
    const controller = new AbortController()
    const { signal } = controller
    requests.set(tab, { page, controller })
    if (session.state === 'expired') return session.requestLogin()
    if (session.state !== 'authenticated' && session.state !== 'disabled') return
    try {
      if (page.scope || isIndexPage(page)) {
        const error = await updateGit(page, signal, false, failed)
        if (signal.aborted) return
        if (error === 'unauthenticated') return session.expire()
      } else {
        const location = { root: page.root ?? root, path: page.path }
        const result = await readFile(location, signal, encodingFor(location))
        if (signal.aborted || tab.source !== page) return
        if (result === 'unauthenticated') return session.expire()
        applyFileRefresh(page, result)
      }
      requests.delete(tab)
      tab.refreshing = false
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
    for (const [tab, { page, controller }] of requests) {
      controller.abort()
      void run(tab, page)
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
      if (file) cleanup(watchFile(root, pane, file))
    }, { immediate: true })

    followGitPage(pane, page => autoRefreshEnabled('git') && visible(pane) && gitReady.value && trusted(page), failed)
  }

  return function refresh(tab: ReadingTab) {
    const page = available(tab.source)
    if (!page || tab.refreshing) return
    tab.refreshing = true
    void run(tab, page)
  }
}
