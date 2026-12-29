import { onScopeDispose, shallowRef, watch, type Ref } from 'vue'

import type { SegmentError } from '../../api/segment'
import { session } from '../../auth/session'
import { fileError } from '../reader'
import type { Direction } from './window'

export type AdjacentRead = Direction | 'readingLeft'
type Operation = AdjacentRead | 'open' | 'jump' | 'jumpEnd' | 'lineStart' | 'nextLine' | 'resolve' | 'count'
type Read = (signal: AbortSignal, allowLongScan: boolean) => Promise<SegmentError | undefined>

export function readDirection(kind: AdjacentRead): Direction {
  return kind === 'readingLeft' ? 'before' : kind
}

export function messageFor(error: SegmentError, kind: Operation) {
  switch (error) {
    case 'scanLimitExceeded': return 'reader.segment.scan.' + (kind === 'readingLeft' ? 'before' : kind)
    case 'busy':
    case 'changed': return 'reader.segment.' + error
    case 'unauthenticated': return 'files.error.readFailed'
    case 'outOfRange': return 'reader.jump.outOfRange'
    case 'requestTooLarge':
    case 'invalidRequest': return 'reader.loadFailed'
    default: return fileError(error)
  }
}

interface OperationState {
  kind: Operation
  read: Read
  error?: SegmentError
  cancelled?: boolean
  controller?: AbortController
}

// One user action and one adjacent read can run independently. Replacing
// the window ends the old adjacent read, even if it was waiting for retry.
export function useReadOperation(changed: Ref<boolean>) {
  const state = shallowRef<OperationState>()

  function clear() {
    state.value?.controller?.abort()
    state.value = undefined
  }

  function cancel() {
    const current = state.value
    clear()
    if (current) state.value = { kind: current.kind, read: current.read, cancelled: true }
  }

  async function run(kind: Operation, read: Read, allowLongScan = false) {
    clear()
    if (changed.value && kind !== 'open') {
      state.value = { kind, read, error: 'changed' }
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    state.value = { kind, read, controller }
    if (session.state === 'expired') {
      state.value = { kind, read, error: 'unauthenticated' }
      session.requestLogin()
      return
    }
    try {
      const error = await read(signal, allowLongScan)
      if (signal.aborted) return
      state.value = error ? { kind, read, error } : undefined
      if (error === 'changed' && kind !== 'open') changed.value = true
      if (error === 'unauthenticated') session.expire()
    } catch (cause) {
      if (!signal.aborted) throw cause
    }
  }

  // A conflict at either edge invalidates all reads of this version.
  watch(changed, stale => {
    const current = state.value
    if (stale && current?.controller && current.kind !== 'open') clear()
  }, { flush: 'sync' })

  watch(() => session.state, value => {
    if (value !== 'expired') return
    const current = state.value
    if (!current?.controller) return
    clear()
    state.value = { kind: current.kind, read: current.read, error: 'unauthenticated' }
  })
  onScopeDispose(clear)

  function retry() {
    const current = state.value
    if (current) void run(current.kind, current.read, current.error === 'scanLimitExceeded')
  }

  return { state, clear, cancel, run, retry }
}
