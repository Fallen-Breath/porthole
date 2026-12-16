import { computed, onScopeDispose, ref, shallowReactive, watch } from 'vue'

import { useNotices } from '../notices'
import {
  childOf, childOnReturn, directoryNotice, displayPath,
  type Directory, type DirectoryAction, type DirectoryFailure, type Location,
} from './directory'
import { useDirectoryRequests } from './directoryRequests'
import { compactChild, isFolder, showHidden, view } from './display'

function within(path: string, ancestor: string) {
  return !ancestor || path === ancestor || path.startsWith(ancestor + '/')
}

function parent(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

export function useFileBrowser(initial: Directory) {
  const notices = useNotices()
  const branches = shallowReactive(new Map<string, Directory>([['', initial]]))
  const current = ref('')
  const directory = computed(() => branches.get(current.value)!)
  const failedRefreshes = computed(() => [...branches.values()].filter(folder => folder.refreshError))
  const cursor = ref('')
  const revealedPath = ref('')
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
    if (view.value === 'list' && action !== 'locate') {
      const selected = action === 'refresh' ? cursor.value : childOnReturn(directory.value, next)
      if (action !== 'refresh') revealedPath.value = selected
      branches.set(path, next)
      showList(path, selected)
      return
    }

    branches.set(path, next)
    if (action === 'refresh' || action === 'locate') {
      const children = new Set(next.listing.entries.filter(item => isFolder(item) && !item.error)
        .map(item => childOf(next, item.name).path))
      for (const key of [...branches.keys(), ...requests.tasks.keys()]) {
        if (key && parent(key) === path && !children.has(key)) discard(key)
      }
      if (action === 'locate') followPath(next)
      return
    }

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

  function failed(problem: DirectoryFailure) {
    const { target, action } = problem
    const notice = directoryNotice(problem)
    if (action === 'locate') {
      const path = revealedPath.value
      notices.show('locate', { ...notice, path: displayPath(target.path), retry: () => locate(path) })
      return
    }
    if (view.value === 'list') {
      notices.show('list', { ...notice, retry: () => navigate(target, action) })
      return
    }

    const { path } = target
    if (action === 'refresh') {
      const folder = branches.get(path)
      if (!folder) return
      // Keep the error with the old listing even after the notice is dismissed.
      branches.set(path, { ...folder, refreshError: problem.error })
      if (!notices.has('refreshTree')) {
        notices.show('refreshTree', {
          message: 'refreshFailed',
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
    if (folder?.refreshError) requests.start(folder, 'refresh')
  }

  function cancel() {
    requests.stop()
    notices.close('list')
    notices.close('refreshTree')
    notices.close('locate')
    destination = ''
  }

  onScopeDispose(() => {
    cancel()
    branches.clear()
  })

  function locate(path: string) {
    stopLocating()
    if (view.value === 'list') cancel()
    destination = ''
    revealedPath.value = path
    followPath()
  }

  // Reuse expanded branches. A missing name may have been added since the last listing.
  function followPath(fresh?: Directory) {
    let path = ''
    for (const name of revealedPath.value.split('/')) {
      const folder = branches.get(path)
      const item = folder?.listing.entries.find(entry => entry.name === name)
      const child = path ? path + '/' + name : name
      const last = child === revealedPath.value
      if (!item || item.error || (last ? item.info?.kind !== 'file' : !isFolder(item))) {
        if (!folder || folder !== fresh) {
          requests.cancel(path)
          requests.start({ root: initial.root, path }, 'locate')
          return
        }
        notices.show('locate', {
          message: item?.link && item.error === 'notFound' ? 'targetMissing'
            : item?.error ? 'folderError.' + item.error : 'locateFailed',
          path: displayPath(child),
          retry: () => locate(revealedPath.value),
        })
        return
      }
      if (view.value === 'tree') {
        current.value = path
        cursor.value = child
      } else if (last) {
        // Keep the previous list visible until the whole path has been found.
        showList(path, child)
      }
      path = child
    }
  }

  function stopLocating() {
    if (!revealedPath.value) return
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
    if (path !== revealedPath.value) stopLocating()
    destination = ''
    if (view.value === 'list') requests.stop()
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
    directory, branches, cursor, navigate, collapse, moveCursor, selectFile,
    reading: requests.tasks, cancel, retryRefresh, locate, revealedPath,
  }
}
