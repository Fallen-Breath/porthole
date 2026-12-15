import { shallowRef, watch } from 'vue'

import { readDirectory, type DirectoryListing, type DirectoryRequest } from '../api/directory'
import { session } from '../auth/session'

export type Location = Required<DirectoryRequest>
export interface Directory extends Location {
  listing: DirectoryListing
}

interface Read {
  target: Location
  action: 'navigate' | 'up' | 'refresh' | 'input' | 'open'
}

export interface DirectoryFailure extends Read {
  error: Exclude<Awaited<ReturnType<typeof readDirectory>>, DirectoryListing | 'unauthenticated'>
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

export function useDirectory(onOpen?: (directory: Directory) => void) {
  const directory = shallowRef<Directory>()
  const pending = shallowRef<Read>()
  const failure = shallowRef<DirectoryFailure>()

  function read(target: Location, action: Read['action'] = 'navigate') {
    const task = pending.value
    if (task && task.target.root === target.root && task.target.path === target.path && task.action === action) return
    failure.value = undefined
    pending.value = { target, action }
  }

  function cancel() {
    pending.value = undefined
    failure.value = undefined
  }

  function retry() {
    if (failure.value) read(failure.value.target, failure.value.action)
  }

  watch(() => session.prompt, shown => {
    if (!shown && session.state === 'expired' && pending.value) cancel()
  })

  // Only the current, uncancelled read resumes after sign-in.
  watch([pending, () => session.state], async ([task, state], _, onCleanup) => {
    if (!task) return
    if (state === 'expired') {
      // Let an opening picker finish taking focus before stacking the sign-in dialog.
      const frame = requestAnimationFrame(() => { session.prompt = true })
      onCleanup(() => cancelAnimationFrame(frame))
      return
    }
    if (state !== 'authenticated' && state !== 'disabled') return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    const { signal } = controller
    try {
      const result = await readDirectory(task.target, signal)
      if (signal.aborted) return
      if (result === 'unauthenticated') {
        session.expire()
        return
      }
      pending.value = undefined
      if (typeof result === 'string') {
        failure.value = { ...task, error: result }
        return
      }
      const loaded = { root: task.target.root, path: task.target.path, listing: result }
      if (task.action === 'open' && onOpen) onOpen(loaded)
      else directory.value = loaded
    } catch (error) {
      if (!signal.aborted) throw error
    }
  })

  return { directory, pending, failure, read, cancel, retry }
}
