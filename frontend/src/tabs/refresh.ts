import { onScopeDispose, watch, type Ref } from 'vue'

import { readFile } from '../api/file'
import { readDiff } from '../api/git'
import { lastStatus, onLoginDismissed, session } from '../auth/session'
import { foreground } from '../connection'
import { pollGit } from '../git/refresh'
import { refreshDiff } from '../reader/context'
import type { DiffPage, Source } from '../reader/reader'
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

async function updateDiff(page: DiffPage, signal: AbortSignal, automatic: boolean, failed: ReadFailed) {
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
  if (result === 'unauthenticated') return result
  if (typeof result === 'string') {
    failed(result)
    page.refreshError = result
    if (result !== 'gone') return result
    page.changed = true
    return
  }
  page.elapsedMs = result.elapsedMs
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

export function followDiff(
  target: Ref<DiffPage | undefined>, enabled: () => boolean,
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
      ? { elapsedMs: page.elapsedMs, error: reason === 'gone' ? undefined : reason }
      : resume || reason ? undefined : page
    cleanup(pollGit(3000, last, async signal => {
      const error = await updateDiff(page, signal, true, failed)
      if (error === 'unauthenticated') session.expire()
      return { elapsedMs: page.elapsedMs, error }
    }))
  })
}

// An explicit refresh belongs to its tab, even when another tab becomes visible.
export function useTabRefresh(
  root: string, tabs: () => ReadingTab[], trusted: (diff: DiffPage) => boolean, failed: ReadFailed,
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
      if (page.scope) {
        const error = await updateDiff(page, signal, false, failed)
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

  watch(() => tabs().map(({ source, refreshing }) => {
    if (refreshing && source.content && (!source.scope || trusted(source))) return source
  }), pages => {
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
    const page = tab.source
    if (!page.content || tab.refreshing || (page.scope ? !trusted(page) : page.version)) return
    tab.refreshing = true
    void run(tab, page)
  }
}
