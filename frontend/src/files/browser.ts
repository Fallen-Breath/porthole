import { computed, ref, shallowReactive, watch } from 'vue'

import { useNotices } from '../notices'
import {
  childOf, childOnReturn, directoryNotice, displayPath, useDirectoryRequests,
  type Directory, type DirectoryAction, type DirectoryFailure, type Location,
} from './directory'
import { compactChild, isFolder, view } from './display'

function within(path: string, ancestor: string) {
  return !ancestor || path === ancestor || path.startsWith(ancestor + '/')
}

function parent(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

export function useFileBrowser() {
  const notices = useNotices()
  const branches = shallowReactive(new Map<string, Directory>())
  const current = ref('')
  const directory = computed(() => branches.get(current.value))
  const cursor = ref('')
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
    if (action === 'refresh' || action === 'refreshTree') {
      const children = new Set(next.listing.entries.filter(item => isFolder(item) && !item.error)
        .map(item => childOf(next, item.name).path))
      for (const key of [...branches.keys(), ...requests.tasks.keys()]) {
        if (key && parent(key) === path && !children.has(key)) discard(key)
      }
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
    destination = ''
  }

  function reset(root?: Directory) {
    cancel()
    branches.clear()
    if (root) branches.set('', root)
    current.value = ''
    cursor.value = ''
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
    cursor.value = path
    destination = ''
    if (view.value === 'list') requests.stop()
  }

  function navigate(target: Location, action: DirectoryAction = 'navigate') {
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
    cancel()
    cursor.value = mode === 'tree' ? current.value : ''
  })

  return { directory, branches, cursor, reset, navigate, collapse, moveCursor, reading: requests.tasks, cancel }
}
