import { onScopeDispose, watch, type Ref } from 'vue'

import { readFile } from '../api/file'
import { readBlob, readDiff, readIndex } from '../api/git'
import { lastStatus, onLoginDismissed, session } from '../auth/session'
import { foreground } from '../connection'
import { pollGit } from '../git/refresh'
import { refreshDiff } from '../reader/context'
import { canRefresh, isIndexPage, type DiffPage, type IndexPage, type ReadingPage, type Source } from '../reader/reader'
import type { ReadingTab } from './tabs'

export function applyFileRefresh(file: Source, result: Exclude<Awaited<ReturnType<typeof readFile>>, 'unauthenticated'>) {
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
  const knownVersion = content.version
  const result = await readDiff(
    { root, path }, scope, page.path, signal,
    automatic && page.paused && knownVersion
      ? { knownVersion, checkOnly: true }
      : { knownVersion, contextBase: page.context ? content.old.id : undefined },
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
  if (!page.paused || !automatic) page.updated = Date.now()
  if ('content' in result) refreshDiff(page, result.content, result.context)
  else {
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

export function followGitPage(
  target: Ref<GitPage | undefined>, enabled: () => boolean,
  busy: () => 'refresh' | 'open' | undefined, failed: ReadFailed,
) {
  const allowed = () => {
    const page = target.value
    return !!page && !(page.paused && page.changed) && enabled() && foreground.value && !lastStatus.value?.error
  }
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

// An explicit refresh belongs to its tab, even when another tab becomes visible.
export function useTabRefresh(
  root: string, tabs: () => ReadingTab[], trusted: (page: GitPage) => boolean, failed: ReadFailed,
) {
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
        const result = await readFile({ root: page.root ?? root, path: page.path }, signal)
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

  return function refresh(tab: ReadingTab) {
    const page = available(tab.source)
    if (!page || tab.refreshing) return
    tab.refreshing = true
    void run(tab, page)
  }
}
