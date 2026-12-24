import { computed, ref, shallowReactive, shallowRef, watch, type Ref } from 'vue'

import { readStatus, type Repository } from '../api/git'
import { lastStatus, session } from '../auth/session'
import { foreground } from '../connection'
import { pollGit } from './refresh'
import { addChanges, changeCount, newStatus, type ChangeCount, type WorkspaceStatus } from './status'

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
          status.value = { ...next, streaming: true }
          error.value = ''
        }
      }
    }, automatic ? 'low' : 'auto')
    if (!signal.aborted && typeof result !== 'string') elapsed = result.elapsedMs ?? 0
    const end = typeof result === 'string' ? result : result.end
    if (signal.aborted || !next || (end !== 'complete' && end !== 'incomplete')) {
      // Keep the rows already shown, but stop following this scan even if it never sent an end marker.
      if (next && status.value?.files === next.files) status.value = next
      if (signal.aborted) return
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
      const previous = wasBusy || (oldBase && base > oldBase) ? { elapsedMs: elapsed, error: error.value } : undefined
      cleanup(pollGit(base, previous, async signal => {
        await read(signal, true)
        return { elapsedMs: elapsed, error: error.value }
      }))
    }, { flush: 'post' }) // Let a manual refresh finish discovery and start reading first.
  }

  return { status, summary, countFor, error, reading, retry, follow }
}
