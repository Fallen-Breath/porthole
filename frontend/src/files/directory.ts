import { computed, onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'

import { readDirectory, type DirectoryListing, type DirectoryRequest, type FileError } from '../api/directory'
import { session } from '../auth/session'

export type Location = Required<DirectoryRequest>
export interface Directory extends Location {
  listing: DirectoryListing
}

export type DirectoryAction = 'initial' | 'navigate' | 'locate' | 'up' | 'refresh' | 'refreshTree' | 'input' | 'open'

interface Read {
  target: Location
  action: DirectoryAction
}

export interface DirectoryFailure extends Read {
  error: FileError | 'unavailable' | 'connection'
}

export function absolutePath({ root, path }: Location) {
  return path ? (root === '/' ? '' : root) + '/' + path : root
}

export function rootLocation(input: string): Location {
  // Leave ".." to the server: its meaning depends on symlinks along the way.
  const root = input.replace(/\/{2,}/g, '/')
  return { root: root === '/' ? root : root.replace(/\/$/, ''), path: '' }
}

// Keep line breaks visible without changing the path used to open the entry.
export function displayPath(path: string) {
  return /[\r\n\t]/.test(path) ? JSON.stringify(path) : path
}

export function childOf({ root, path }: Location, name: string): Location {
  return { root, path: path ? path + '/' + name : name }
}

// The picker can change roots while ascending, so compare the full access paths.
export function childOnReturn(from: Location | undefined, to: Location) {
  if (!from) return ''
  const path = absolutePath(to)
  const prefix = path === '/' ? path : path + '/'
  const previous = absolutePath(from)
  const name = previous.startsWith(prefix) ? previous.slice(prefix.length).split('/')[0] : undefined
  return name ? childOf(to, name).path : ''
}

export function directoryNotice({ action, error, target }: DirectoryFailure) {
  if ((action === 'refresh' || action === 'refreshTree') && (error === 'connection' || error === 'unavailable')) {
    return { message: 'refreshFailed' }
  }
  if (error === 'permissionDenied') {
    if (action === 'up') return { message: 'deniedParent' }
    if (action === 'navigate') {
      return { message: 'deniedFolder', name: displayPath(absolutePath(target).split('/').pop() || '/') }
    }
  }
  return { message: 'folderError.' + error }
}

export function useDirectoryReader(loaded: (directory: Directory, action: DirectoryAction) => void) {
  const failure = shallowRef<DirectoryFailure>()
  const requests = useDirectoryRequests(loaded, problem => { failure.value = problem })
  const pending = computed(() => requests.tasks.values().next().value)

  function read(target: Location, action: DirectoryAction = 'navigate') {
    const task = pending.value
    if (task && task.target.root === target.root && task.target.path === target.path && task.action === action) return
    cancel()
    requests.start(target, action)
  }

  function cancel() {
    requests.stop()
    failure.value = undefined
  }

  function retry() {
    if (failure.value) read(failure.value.target, failure.value.action)
  }

  return { pending, reading: requests.tasks, failure, read, cancel, retry }
}

interface Task extends Read {
  controller?: AbortController
}

// A picker or list has one destination. A tree can have a request per expanded path.
export function useDirectoryRequests(
  loaded: (directory: Directory, action: DirectoryAction) => void,
  failed: (failure: DirectoryFailure) => void,
) {
  const tasks = shallowReactive(new Map<string, Task>())
  let promptFrame = 0

  function cancel(key: string) {
    tasks.get(key)?.controller?.abort()
    tasks.delete(key)
    if (!tasks.size) cancelAnimationFrame(promptFrame)
  }

  function stop() {
    for (const key of tasks.keys()) cancel(key)
  }

  function start(target: Location, action: DirectoryAction) {
    if (tasks.has(target.path)) return
    const task = { target, action }
    tasks.set(target.path, task)
    void run(task)
  }

  async function run(task: Task) {
    if (session.state === 'expired') {
      // Let an opening picker take focus before stacking the sign-in dialog.
      cancelAnimationFrame(promptFrame)
      promptFrame = requestAnimationFrame(() => { session.prompt = true })
      return
    }
    if (session.state !== 'authenticated' && session.state !== 'disabled') return
    const { action } = task
    task.controller = new AbortController()
    const { signal } = task.controller
    try {
      const result = await readDirectory(action === 'initial' ? undefined : task.target, signal)
      if (signal.aborted) return
      if (result === 'unauthenticated') {
        session.expire()
        return
      }
      tasks.delete(task.target.path)
      if (typeof result === 'string') return failed({ target: task.target, action, error: result })
      const target = action === 'initial' && result.root ? rootLocation(result.root) : task.target
      if ('error' in result) return failed({ target, action, error: result.error })
      loaded({ ...target, listing: result }, action)
    } catch (error) {
      if (!signal.aborted) throw error
    }
  }

  watch(() => session.prompt, shown => {
    if (!shown && session.state === 'expired') stop()
  })
  watch(() => session.state, () => {
    cancelAnimationFrame(promptFrame)
    for (const task of tasks.values()) {
      task.controller?.abort()
      void run(task)
    }
  })
  onScopeDispose(stop)
  return { tasks, start, cancel, stop }
}
