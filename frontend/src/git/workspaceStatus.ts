import { computed, ref, shallowReactive, shallowRef, watch, type Ref } from 'vue'

import { readStatus, type Repository } from '../api/git'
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

  function retry() {
    if (!reading.value) reload.value++
  }

  function countFor(repo: Repository) {
    return repo === selected.value ? summary.value : counts.get(repo.root)
  }

  const inputs = [
    () => selected.value?.path, () => selected.value?.root, () => selected.value?.access === 'trusted', ready, reload,
  ] as const
  watch(inputs, async ([path, root, allowed, active], [oldPath, oldRoot, wasTrusted], cleanup) => {
    if (path !== oldPath || root !== oldRoot) {
      // Only the picker needs a count after leaving a worktree.
      if (update && oldRoot && wasTrusted && summary.value) counts.set(oldRoot, summary.value)
      if (root) counts.delete(root)
      status.value = undefined
      error.value = ''
    }
    if (!root || !allowed || !active) return
    const controller = new AbortController()
    const firstRead = !status.value
    let next: WorkspaceStatus | undefined
    reading.value = true

    cleanup(() => {
      controller.abort()
      reading.value = false
    })

    const result = await readStatus(selected.value!, controller.signal, batch => {
      if (controller.signal.aborted) return
      if ('head' in batch) next = newStatus(batch.head)
      else if (next) {
        addChanges(next, batch.changes)
        // Only the first read publishes batches. A refresh keeps the whole previous result.
        if (firstRead) {
          status.value = { ...next }
          error.value = ''
        }
      }
    })
    if (controller.signal.aborted) return
    reading.value = false
    if (!next || (result !== 'complete' && result !== 'incomplete')) {
      if (result !== 'unauthenticated') error.value = result
      failed(result)
      return
    }
    next.incomplete = result === 'incomplete'
    next.updated = Date.now()
    status.value = next
    error.value = ''
    update?.({ ...selected.value!, branch: next.head.branch, commit: next.head.commit })
  })

  return { status, summary, countFor, error, reading, retry }
}
