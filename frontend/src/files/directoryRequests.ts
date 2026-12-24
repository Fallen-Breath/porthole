import { computed, onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'

import { readDirectory } from '../api/directory'
import { onLoginDismissed, session } from '../auth/session'
import {
  rootLocation, type Directory, type DirectoryAction, type DirectoryFailure, type DirectoryRead, type Location,
} from './directory'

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

interface Task extends DirectoryRead {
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
      if (task.action === 'preview') return cancel(task.target.path)
      // Let an opening picker take focus before stacking the sign-in dialog.
      cancelAnimationFrame(promptFrame)
      promptFrame = requestAnimationFrame(() => {
        if (tasks.size && session.state === 'expired') session.requestLogin()
      })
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
      const target = result.root ? rootLocation(result.root) : task.target
      if ('error' in result) return failed({ target, action, error: result.error })
      if (action === 'refresh' && result.readError) return failed({ target, action, error: result.readError })
      loaded({ root: target.root, path: target.path, listing: result }, action)
    } catch (error) {
      if (!signal.aborted) throw error
    }
  }

  onLoginDismissed(stop)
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
