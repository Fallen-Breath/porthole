import { computed, ref, shallowReactive, shallowRef, watch, type Ref } from 'vue'

import { readStatus, type Repository } from '../api/git'
import { lastStatus, session } from '../auth/session'
import { foreground, reportConnectionFailure } from '../connection'
import { addChanges, changeCount, newStatus, type ChangeCount, type WorkspaceStatus } from './status'

function refreshDelay(base: number, elapsed: number) {
  return Math.max(base, Math.min(20_000, elapsed * 50), elapsed * 2)
}

export function useWorkspaceStatus(
  selected: Ref<Repository | undefined>,
  ready: Ref<boolean>,
  failed: (reason: string) => void,
  update?: (repo: Repository) => void,
) {
  const status = shallowRef<WorkspaceStatus>()
  const summary = computed(() => status.value && changeCount(status.value))
  const counts = shallowReactive(new Map<string, ChangeCount>())
  const error = ref('')
  const reading = ref(false)
  const reload = ref(0)
  let elapsed = 0

  function retry() {
    if (!reading.value) reload.value++
  }

  function countFor(repo: Repository) {
    return repo === selected.value ? summary.value : counts.get(repo.root)
  }

  const inputs = [
    () => selected.value?.path, () => selected.value?.root, () => selected.value?.access === 'trusted', ready, reload,
  ] as const
  watch(inputs, async ([path, root, allowed, active, attempt], [oldPath, oldRoot, wasTrusted, , previous], cleanup) => {
    if (path !== oldPath || root !== oldRoot) {
      // Only the picker needs a count after leaving a worktree.
      if (update && oldRoot && wasTrusted && summary.value) counts.set(oldRoot, summary.value)
      if (root) counts.delete(root)
      status.value = undefined
      error.value = ''
      elapsed = 0
    }
    if (!root || !allowed || !active) return
    // Resuming an already loaded list follows the user's refresh setting.
    if (status.value?.updated && attempt === previous) return
    const controller = new AbortController()
    reading.value = true
    cleanup(() => {
      controller.abort()
      reading.value = false
    })
    await read(controller.signal, false)
    if (!controller.signal.aborted) reading.value = false
  })

  async function read(signal: AbortSignal, automatic: boolean) {
    const firstRead = !status.value
    let next: WorkspaceStatus | undefined
    const result = await readStatus(selected.value!, signal, batch => {
      if (signal.aborted) return
      if ('head' in batch) next = newStatus(batch.head)
      else if (next) {
        addChanges(next, batch.changes)
        // Only the first read publishes batches. A refresh keeps the whole previous result.
        if (firstRead) {
          status.value = { ...next }
          error.value = ''
        }
      }
    }, automatic ? 'low' : 'auto')
    if (signal.aborted) return
    if (typeof result !== 'string') elapsed = result.elapsedMs ?? 0
    const end = typeof result === 'string' ? result : result.end
    if (!next || (end !== 'complete' && end !== 'incomplete')) {
      if (end === 'unauthenticated' && automatic) return session.expire()
      if (end !== 'unauthenticated') error.value = end
      failed(end)
      return
    }
    next.incomplete = end === 'incomplete'
    next.updated = Date.now()
    status.value = next
    error.value = ''
    update?.({ ...selected.value!, branch: next.head.branch, commit: next.head.commit })
  }

  // Only the sidebar follows changes. A list requested to restore a Diff's review order is a single read.
  function follow(view: Ref<'changes' | 'files' | undefined>) {
    const interval = computed(() => {
      if (!foreground.value || !ready.value || lastStatus.value?.error || selected.value?.access !== 'trusted') return
      if (view.value) return view.value === 'changes' ? 3000 : 10_000
    })
    watch([interval, reading], ([base, busy], [oldBase, wasBusy], cleanup) => {
      if (!base || busy) return
      const controller = new AbortController()
      let timer: number | undefined
      cleanup(() => {
        controller.abort()
        window.clearTimeout(timer)
      })

      const schedule = (allowRetry: boolean) => {
        if (error.value && !['connection', 'unavailable', 'timeout', 'busy', 'readFailed'].includes(error.value)) return
        // After one retry, keep polling slowly until a complete response arrives.
        const minimum = error.value && !allowRetry ? 60_000 : base
        timer = window.setTimeout(check, refreshDelay(minimum, elapsed))
      }

      async function check() {
        const wasHealthy = !error.value
        await read(controller.signal, true)
        if (controller.signal.aborted) return
        if (error.value === 'connection' || error.value === 'unavailable') reportConnectionFailure()
        schedule(wasHealthy)
      }

      if (wasBusy || (oldBase && base > oldBase)) schedule(wasBusy)
      else void check()
    }, { flush: 'post' }) // Let a manual refresh finish discovery and start reading first.
  }

  return { status, summary, countFor, error, reading, retry, follow }
}
