import { computed, onScopeDispose, ref, shallowReactive, watch, type Ref } from 'vue'

import { readDirectory } from '../api/directory'
import { session } from '../auth/session'
import { reportConnectionFailure } from '../connection'
import { useNotices } from '../notices'
import { autoRefreshEnabled } from '../preferences'
import { waitForIdle, watchTarget } from '../updates'
import {
  childOf, childOnReturn, directoryNotice, displayPath, isFolder,
  type Directory, type DirectoryAction, type DirectoryFailure, type Location,
} from './directory'
import { useDirectoryRequests } from './directoryRequests'
import { compactChild, showHidden, view } from './listing'

function within(path: string, ancestor: string) {
  return !ancestor || path === ancestor || path.startsWith(ancestor + '/')
}

function parent(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

interface LocateTarget {
  kind: 'file' | 'directory'
  path: string
  cursor: string
  saved?: BrowserSnapshot
  onLocated?: (directoryPath: string) => void
}

export interface BrowserSnapshot {
  path: string
  cursor: string
  revealedPath: string
  offset: number
  expanded: string[]
}

export function useFileBrowser(initial: Directory, visible: Readonly<Ref<boolean>>, onNavigate: (path: string) => void) {
  const notices = useNotices()
  const branches = shallowReactive(new Map<string, Directory>([['', initial]]))
  const current = ref('')
  const directory = computed(() => branches.get(current.value)!)
  const failedRefreshes = computed(() => [...branches.values()].filter(folder => folder.refreshError))
  const cursor = ref('')
  const revealedPath = ref('')
  let locating: LocateTarget | undefined
  let expanding: Set<string> | undefined
  // Multiple folders may expand at once. Only the latest selection follows a compact chain.
  let destination = ''

  function showList(path: string, selected: string) {
    current.value = path
    cursor.value = selected
    for (const key of branches.keys()) {
      if (!within(path, key)) branches.delete(key)
    }
  }

  const requests = useDirectoryRequests((next, action) => {
    const { path } = next
    if (action === 'resume') {
      branches.set(path, next)
      expandSavedChildren(next)
      return
    }
    if (view.value === 'list' && action !== 'locate') {
      if (action !== 'refresh' && path !== current.value) onNavigate(path)
      const selected = action === 'refresh' ? cursor.value : childOnReturn(directory.value, next)
      if (action !== 'refresh') revealedPath.value = selected
      branches.set(path, next)
      showList(path, selected)
      return
    }

    if (action === 'refresh' || action === 'locate') {
      // A lookup can re-read an expanded parent. Missing children in a partial read aren't deletions.
      if (next.listing.readError && branches.has(path)) {
        return failed({ target: next, action, error: next.listing.readError })
      }
      replaceBranch(next)
      if (action === 'locate') followPath(next)
      return
    }

    branches.set(path, next)
    const follow = destination === path
    if (follow) {
      current.value = path
      cursor.value = path
    }
    const only = compactChild(next)
    if (only) {
      const child = childOf(next, only.name)
      if (follow) destination = child.path
      requests.start(child, 'navigate')
    }
  }, failed)

  function replaceBranch(next: Directory) {
    branches.set(next.path, next)
    const children = new Set(next.listing.entries.filter(item => isFolder(item) && !item.error)
      .map(item => childOf(next, item.name).path))
    for (const key of [...branches.keys(), ...requests.tasks.keys()]) {
      if (key && parent(key) === next.path && !children.has(key)) discard(key)
    }
  }

  const subscriptions = new Map<string, () => void>()
  function watchedPaths() {
    if (!visible.value || !autoRefreshEnabled('files')) return []
    if (view.value === 'list') return [current.value]
    const paths = [...branches.keys()]
    if (showHidden.value) return paths
    const reveal = revealedPath.value || current.value
    return paths.filter(path => {
      for (let part = path; part && !within(reveal, part); part = parent(part)) {
        if (part.slice(part.lastIndexOf('/') + 1).startsWith('.')) return false
      }
      return true
    })
  }

  watch(watchedPaths, paths => {
    const wanted = new Set(paths)
    for (const [path, stop] of subscriptions) {
      if (wanted.has(path)) continue
      stop()
      subscriptions.delete(path)
    }
    for (const path of wanted) {
      if (subscriptions.has(path)) continue
      const target = { kind: 'directory' as const, root: initial.root, path }
      subscriptions.set(path, watchTarget(target, async (event, signal) => {
        if (event.type === 'error') {
          markStale(path, 'invalidPath')
          return
        }
        await checkDirectory(target, signal)
      }))
    }
  }, { immediate: true })

  // Replacing a listing can prune a whole branch, including a pending path lookup.
  // Keep user reads in charge until they finish. The observer coalesces changes meanwhile.
  async function checkDirectory(target: Location, signal: AbortSignal) {
    const { path } = target
    function busy() {
      for (const key of requests.tasks.keys()) {
        if (within(key, path)) return true
      }
      return false
    }

    let retried = false
    while (!signal.aborted) {
      if (busy()) {
        await waitForIdle(busy, signal)
        continue
      }
      // A child may have been opened and finished loading before its old parent listing arrives.
      let interrupted = false
      const stop = watch(busy, () => { interrupted = true }, { once: true })
      const result = await readDirectory(target, signal, 'low').finally(stop)
      if (signal.aborted) return
      if (result === 'unauthenticated') return session.expire()
      if (interrupted) continue
      if (typeof result === 'string') {
        markStale(path, result)
        if (retried) return
        // A short interruption may end without another change or a service-wide outage.
        retried = true
        reportConnectionFailure()
        await new Promise(resolve => setTimeout(resolve, 2000))
        continue
      }
      if ('error' in result) return markStale(path, result.error)
      if (result.readError) return markStale(path, result.readError)
      return replaceBranch({ root: target.root, path, listing: result })
    }
  }

  function markStale(path: string, error: DirectoryFailure['error']) {
    const folder = branches.get(path)
    if (folder && folder.refreshError !== error) branches.set(path, { ...folder, refreshError: error })
  }

  function listPosition(offset: number) {
    const saved = locating?.saved
    return saved ? { path: saved.path, cursor: saved.cursor, offset: saved.offset }
      : { path: current.value, cursor: cursor.value, offset }
  }

  function snapshot(offset: number): BrowserSnapshot {
    return locating?.saved ?? {
      ...listPosition(offset), revealedPath: revealedPath.value,
      expanded: [...branches.keys()].filter(path => path !== ''),
    }
  }

  function resume(saved: BrowserSnapshot, ready: (offset: number) => void) {
    const target: LocateTarget = {
      kind: 'directory', path: saved.path, cursor: saved.cursor, saved,
      onLocated: () => ready(saved.offset),
    }
    if (view.value === 'list') return reveal(target)

    locating = target
    expanding = new Set(saved.expanded)
    expandSavedChildren(initial)

    // Inserting rows above the cursor would otherwise scroll it back into view.
    function finish() {
      expanding = undefined
      if (locating !== target) return
      locating = undefined
      if (!branches.has(saved.path)) return
      current.value = saved.path
      cursor.value = saved.cursor
      revealedPath.value = saved.revealedPath
      ready(saved.offset)
    }
    if (requests.tasks.size) watch(() => requests.tasks.size === 0, finish, { once: true })
    else finish()
  }

  function expandSavedChildren(folder: Directory) {
    if (!expanding?.size) return
    for (const item of folder.listing.entries) {
      if (!isFolder(item) || item.error) continue
      const child = childOf(folder, item.name)
      if (expanding.delete(child.path)) requests.start(child, 'resume')
    }
  }

  function failed(problem: DirectoryFailure) {
    const { target, action } = problem
    const notice = directoryNotice(problem)
    if (action === 'locate') return locateFailed(target.path, notice.message)
    if (action === 'refresh') markStale(target.path, problem.error)
    if (view.value === 'list') {
      notices.show(action === 'refresh' ? 'refreshList' : 'list', {
        ...notice, retry: () => navigate(target, action),
        resolved: action === 'refresh' ? () => !directory.value.refreshError : undefined,
      })
      return
    }

    const { path } = target
    if (action === 'refresh') {
      if (!notices.has('refreshTree')) {
        notices.show('refreshTree', {
          message: 'common.refreshFailed',
          retry: () => {
            for (const failed of failedRefreshes.value) requests.start(failed, 'refresh')
          },
          resolved: () => !failedRefreshes.value.length,
        })
      }
      return
    }
    const name = path.slice(path.lastIndexOf('/') + 1)
    notices.show('branch:' + path, {
      ...notice,
      path: notice.name ? undefined : displayPath(path || target.root),
      retry: () => requests.start(target, action),
      resolved: () => {
        if (view.value !== 'tree' || branches.has(path)) return true
        const folder = branches.get(parent(path))
        return !folder?.listing.entries.some(item => item.name === name && isFolder(item) && !item.error)
      },
    })
  }

  function retryRefresh(path: string) {
    const folder = branches.get(path)
    if (!folder?.refreshError) return
    if (view.value === 'list') navigate(folder, 'refresh')
    else requests.start(folder, 'refresh')
  }

  function cancel() {
    if (locating) stopLocating()
    requests.stop()
    notices.close('list')
    notices.close('refreshList')
    notices.close('refreshTree')
    destination = ''
  }

  // Only these operations can change the visit. Tree expansion and refresh are independent.
  function cancelNavigation() {
    if (locating?.onLocated) stopLocating()
    if (view.value !== 'list') return
    for (const [path, task] of requests.tasks) {
      if (task.action === 'navigate' || task.action === 'up') requests.cancel(path)
    }
    notices.close('list')
  }

  onScopeDispose(() => {
    for (const stop of subscriptions.values()) stop()
    cancel()
    branches.clear()
  })

  function locate(path: string, onLocated?: (directoryPath: string) => void) {
    reveal({ kind: 'file', path, cursor: path, onLocated })
  }

  function restoreDirectory(path: string, cursor: string, onLocated: (directoryPath: string) => void) {
    reveal({ kind: 'directory', path, cursor, onLocated })
  }

  function reveal(target: LocateTarget) {
    stopLocating()
    if (view.value === 'list') {
      cancel()
      if (target.kind === 'directory' && parent(target.cursor) !== target.path) target.cursor = ''
    }
    destination = ''
    locating = target
    revealedPath.value = target.saved?.revealedPath ?? target.cursor
    followPath()
  }

  function locateFailed(path: string, message: string) {
    const target = locating!
    notices.show('locate', { message, path: displayPath(path || initial.root), retry: () => reveal(target) })
  }

  function readBranch(path: string) {
    requests.cancel(path)
    requests.start({ root: initial.root, path }, 'locate')
  }

  // Reuse expanded branches. A missing name may have been added since the last listing.
  function followPath(fresh?: Directory) {
    const target = locating!
    let path = ''
    for (const name of target.path ? target.path.split('/') : []) {
      const folder = branches.get(path)
      const item = folder?.listing.entries.find(entry => entry.name === name)
      const child = path ? path + '/' + name : name
      const file = target.kind === 'file' && child === target.path
      // The link itself is a tree entry even if its target is missing or a directory.
      if (file && item?.link) break
      if (!item || item.error || (file ? item.info?.kind !== 'file' : !isFolder(item))) {
        if (!folder || folder !== fresh) return readBranch(path)
        if (!item && folder.listing.readError) return locateFailed(path, 'files.error.' + folder.listing.readError)
        if (item?.link && item.error === 'notFound') return locateFailed(child, 'files.link.missing')
        if (item?.error) return locateFailed(child, 'files.error.' + item.error)
        return locateFailed(child, item && !file ? 'files.error.notDirectory' : 'files.locateFailed')
      }
      if (file) break
      path = child
    }
    if (!branches.has(path)) return readBranch(path)

    locating = undefined
    // The workspace needs the old path and cursor when recording a new visit.
    target.onLocated?.(path)
    if (view.value === 'tree') {
      current.value = path
      cursor.value = target.cursor || path
    } else {
      showList(path, target.cursor)
    }
  }

  function stopLocating() {
    if (!locating && !revealedPath.value) return
    locating = undefined
    for (const [key, task] of requests.tasks) {
      if (task.action === 'locate') requests.cancel(key)
    }
    notices.close('locate')
    revealedPath.value = ''
  }

  function discard(path: string) {
    for (const key of requests.tasks.keys()) {
      if (within(key, path)) requests.cancel(key)
    }
    for (const key of branches.keys()) {
      if (key && within(key, path)) branches.delete(key)
    }
    if (within(current.value, path)) current.value = parent(path)
    if (within(cursor.value, path)) cursor.value = current.value
    if (within(destination, path)) destination = ''
  }

  function collapse(path: string) {
    discard(path)
    moveCursor(path)
  }

  function moveCursor(path: string, source?: 'focus') {
    cursor.value = path
    // Entering the list with Tab shouldn't cancel a pending navigation.
    if (source === 'focus') return
    if (locating || path !== revealedPath.value) stopLocating()
    destination = ''
    if (view.value === 'list') cancelNavigation()
  }

  function selectFile(path: string) {
    moveCursor(path)
    current.value = parent(path)
  }

  function navigate(target: Location, action: DirectoryAction = 'navigate') {
    stopLocating()
    if (view.value === 'list') {
      if (requests.tasks.has(target.path)) return
      cancel()
      requests.start(target, action)
    } else if (action === 'refresh') {
      for (const folder of branches.values()) requests.start(folder, 'refresh')
    } else {
      cursor.value = target.path
      destination = target.path
      if (branches.has(target.path)) current.value = target.path
      else requests.start(target, action)
    }
  }

  watch(view, mode => {
    stopLocating()
    cancel()
    if (mode === 'tree') cursor.value = current.value
    else if (parent(cursor.value) !== current.value) cursor.value = ''
  }, { flush: 'sync' })
  watch(showHidden, stopLocating)

  return {
    directory, branches, cursor, snapshot, resume, listPosition, navigate, collapse, moveCursor, selectFile,
    reading: requests.tasks, cancel, cancelNavigation, retryRefresh, locate, restoreDirectory, revealedPath,
  }
}
