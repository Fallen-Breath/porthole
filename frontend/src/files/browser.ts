import { computed, onScopeDispose, ref, shallowReactive, watch } from 'vue'

import { useNotices } from '../notices'
import {
  childOf, childOnReturn, directoryNotice, displayPath, useDirectoryRequests,
  type Directory, type DirectoryAction, type DirectoryFailure, type Location,
} from './directory'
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
  const cursor = ref('')
  const revealedFile = ref('')
  // Multiple folders may expand at once. Only the latest selection follows a compact chain.
  let destination = ''

  const requests = useDirectoryRequests((next, action) => {
    const { path } = next
    if (view.value === 'list') {
      if (action !== 'refresh') cursor.value = childOnReturn(directory.value, next)
      branches.set(path, next)
      current.value = path
      for (const key of branches.keys()) {
        if (!within(path, key)) branches.delete(key)
      }
      return
    }

    branches.set(path, next)
    if (action === 'refresh' || action === 'refreshTree' || action === 'locate') {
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
      const path = revealedFile.value
      notices.show('locate', { ...notice, path: displayPath(target.path), retry: () => locate(path) })
      return
    }
    if (view.value === 'list') {
      notices.show('list', { ...notice, retry: () => navigate(target, action) })
      return
    }

    // Only group transport failures while the browser also reports being offline.
    // A server error can affect just one folder, even during a full refresh.
    if (action === 'refreshTree' && problem.error === 'connection' && !navigator.onLine) {
      if (!notices.has('offline')) notices.show('offline', { ...notice, retry: refreshTree })
      return
    }
    const { path } = target
    const previous = branches.get(path)
    const name = path.slice(path.lastIndexOf('/') + 1)
    notices.show('branch:' + path, {
      ...notice,
      path: notice.name ? undefined : displayPath(path || target.root),
      retry: () => requests.start(target, action === 'refreshTree' ? 'refresh' : action),
      resolved: () => {
        if (view.value !== 'tree' || directory.value?.root !== target.root || branches.get(path) !== previous) return true
        if (previous) return false
        const folder = branches.get(parent(path))
        return !folder?.listing.entries.some(item => item.name === name && isFolder(item) && !item.error)
      },
    })
  }

  function refreshTree() {
    notices.close('offline')
    for (const folder of branches.values()) requests.start(folder, 'refreshTree')
  }

  function cancel() {
    requests.stop()
    notices.close('list')
    notices.close('offline')
    notices.close('locate')
    destination = ''
  }

  onScopeDispose(() => {
    cancel()
    branches.clear()
  })

  function locate(path: string) {
    view.value = 'tree'
    stopLocating()
    destination = ''
    revealedFile.value = path
    followPath()
  }

  // Reuse expanded branches. A missing name may have been added since the last listing.
  function followPath(fresh?: Directory) {
    let path = ''
    for (const name of revealedFile.value.split('/')) {
      const folder = branches.get(path)
      const item = folder?.listing.entries.find(entry => entry.name === name)
      const child = path ? path + '/' + name : name
      const last = child === revealedFile.value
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
          retry: () => locate(revealedFile.value),
        })
        return
      }
      current.value = path
      cursor.value = child
      path = child
    }
  }

  function stopLocating() {
    if (!revealedFile.value) return
    for (const [key, task] of requests.tasks) {
      if (task.action === 'locate') requests.cancel(key)
    }
    notices.close('locate')
    revealedFile.value = ''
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

  function moveCursor(path: string) {
    if (path !== revealedFile.value) stopLocating()
    cursor.value = path
    destination = ''
    if (view.value === 'list') requests.stop()
  }

  function navigate(target: Location, action: DirectoryAction = 'navigate') {
    stopLocating()
    if (view.value === 'list') {
      if (requests.tasks.has(target.path)) return
      cancel()
      requests.start(target, action)
    } else if (action === 'refresh') {
      refreshTree()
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
    cursor.value = mode === 'tree' ? current.value : ''
  }, { flush: 'sync' })
  watch(showHidden, stopLocating)

  return { directory, branches, cursor, navigate, collapse, moveCursor, reading: requests.tasks, cancel, locate, revealedFile }
}
