import { computed, onScopeDispose, ref, shallowReactive, shallowRef, watch, type Ref } from 'vue'

import { checkTrust, discover, readStatus, type Repository, type TrustedDirectory, type TrustStatus } from '../api/git'
import { session } from '../auth/session'
import { absolutePath } from '../files/directory'
import { addChanges, markFor, newStatus, type WorkspaceStatus } from './status'

export function useRepositories(folder: string, paths: Ref<string[]>, visible: Ref<boolean>) {
  const actualFolder = ref(folder)
  const ready = computed(() => session.state === 'authenticated' || session.state === 'disabled')
  const repositories = shallowRef<Repository[]>([])
  const parent = shallowRef<Repository>()
  const directories = shallowRef<TrustedDirectory[]>()
  const selection = ref('')
  const selected = computed(() => repositories.value.find(repo => repo.path === selection.value)
    ?? (parent.value?.path === selection.value ? parent.value : undefined))
  const scanned = new Set<string>()
  const visited = new Set<string>()
  const scanning = shallowRef<AbortController>()
  const discoveryError = ref('')
  const incomplete = ref(false)
  const reload = ref(0)

  function retryStatus() {
    reload.value++
  }

  function select(repo: Repository) {
    selection.value = repo.path
    if (repo.access === 'trusted' && session.state === 'expired') session.requestLogin()
  }

  function update(repo: Repository) {
    if (repo.path === parent.value?.path) parent.value = repo
    else repositories.value = repositories.value.map(item => item.path === repo.path ? repo : item)
  }

  function stopScan() {
    scanning.value?.abort()
    scanning.value = undefined
  }

  async function scan(reloadStatus = false) {
    if (scanning.value || !ready.value) return
    const folders = [...visited].filter(folder => !scanned.has(folder))
    if (!folders.length) return
    const controller = new AbortController()
    scanning.value = controller
    const result = await discover(folder, folders, controller.signal)
    if (controller.signal.aborted) return
    scanning.value = undefined
    if (result === 'unauthenticated') return session.expire()
    if (typeof result === 'string') {
      discoveryError.value = result
      return
    }

    discoveryError.value = ''
    const full = folders.includes('')
    const found = new Map((full ? [] : repositories.value).map(repo => [repo.path, repo]))
    for (const repo of result.repositories) found.set(repo.path, repo)
    repositories.value = [...found.values()]
    if (full) {
      actualFolder.value = result.root
      parent.value = result.parent
      directories.value = result.directories
    }
    incomplete.value = result.incomplete || (!full && incomplete.value)
    if (!selected.value) {
      selection.value = found.has(folder) ? folder : found.size === 1 ? repositories.value[0]!.path : ''
    }
    for (const folder of folders) scanned.add(folder)
    if (reloadStatus) retryStatus()
    if (scanned.size < visited.size) void scan()
  }

  function rescan(reloadStatus = false) {
    stopScan()
    scanned.clear()
    void scan(reloadStatus)
  }

  function refresh() {
    if (!ready.value) return session.requestLogin()
    rescan(true)
  }

  watch([paths, ready], ([folders, active]) => {
    for (const folder of folders) visited.add(folder)
    if (!active) return stopScan()
    void scan()
  }, { immediate: true })
  onScopeDispose(stopScan)

  const trustError = ref('')
  const foreground = ref(!document.hidden)
  const recheck = ref(0)

  function resume() {
    foreground.value = !document.hidden
    if (foreground.value) recheck.value++
  }

  window.addEventListener('online', resume)
  document.addEventListener('visibilitychange', resume)
  onScopeDispose(() => {
    window.removeEventListener('online', resume)
    document.removeEventListener('visibilitychange', resume)
  })

  function saved(result: TrustStatus) {
    directories.value = result.directories
    if (result.repository) {
      update(result.repository)
      select(result.repository)
    }
    // Discard any check started before this write, even if the selection didn't change.
    recheck.value++
    rescan()
  }

  // Checking access never starts a Git process.
  watch([selection, visible, foreground, ready, recheck], ([path, shown, active, signedIn], _, cleanup) => {
    if (!active || !signedIn || (!shown && selected.value?.access !== 'trusted')) return
    const controller = new AbortController()
    let timer: number | undefined
    cleanup(() => {
      controller.abort()
      window.clearTimeout(timer)
    })

    async function check() {
      const status = await checkTrust(path || undefined, controller.signal)
      if (controller.signal.aborted) return
      if (status === 'unauthenticated') return session.expire()
      if (typeof status === 'string') {
        trustError.value = status
      } else {
        trustError.value = ''
        const previous = directories.value
        directories.value = status.directories
        const repo = status.repository
        if (repo && (repo.access === 'untrusted' || repo.access !== selected.value?.access || repo.root !== selected.value?.root)) {
          update(repo)
        }
        if (previous && (previous.length !== status.directories.length ||
          previous.some((dir, i) => dir.path !== status.directories[i]!.path || dir.scope !== status.directories[i]!.scope))) rescan()
      }
      timer = window.setTimeout(check, 10_000)
    }
    void check()
  }, { immediate: true })

  const status = shallowRef<WorkspaceStatus>()
  const counts = shallowReactive(new Map<string, { count: number; partial: boolean }>())
  const statusError = ref('')
  const reading = ref(false)
  const root = computed(() => selected.value?.root)
  const trusted = computed(() => selected.value?.access === 'trusted')
  const inputs = [selection, root, trusted, ready, reload] as const

  watch(inputs, async ([path, actual, allowed, active], old, cleanup) => {
    if (path !== old[0] || actual !== old[1]) {
      status.value = undefined
      statusError.value = ''
    }
    reading.value = false
    if (!actual || !allowed || !active) return
    const controller = new AbortController()
    const previous = status.value
    let next: WorkspaceStatus | undefined
    reading.value = true

    // Don't flash a shorter list on a fast refresh. A long untracked
    // scan must still let the user see the new tracked changes early.
    function publish() {
      if (!next || (previous && !next.files.size)) return
      status.value = { ...next }
      statusError.value = ''
    }
    let delay = previous && window.setTimeout(() => {
      delay = undefined
      publish()
    }, 150)
    cleanup(() => {
      window.clearTimeout(delay)
      controller.abort()
    })

    const result = await readStatus(selected.value!, controller.signal, batch => {
      if (controller.signal.aborted) return
      if ('head' in batch) next = newStatus(batch.head)
      else if (next) addChanges(next, batch.changes)
      if (!delay) publish()
    })
    window.clearTimeout(delay)
    if (controller.signal.aborted) return
    reading.value = false
    if (result === 'unauthenticated') return visible.value ? session.requestLogin() : session.expire()
    if (!next || (result !== 'complete' && result !== 'incomplete')) {
      if (previous) status.value = previous
      statusError.value = result
      counts.delete(actual)
      if (result === 'changed' || result === 'untrusted') recheck.value++
      return
    }
    next.incomplete = result === 'incomplete'
    next.updated = Date.now()
    status.value = next
    statusError.value = ''
    const partial = next.incomplete || !!next.modules.length || !!next.untrackedFolders.length
    counts.set(actual, { count: next.files.size, partial })
    update({ ...selected.value!, branch: next.head.branch, commit: next.head.commit })
  })

  function fileMark(path: string) {
    if (!trusted.value || !root.value || !status.value) return
    const full = absolutePath({ root: actualFolder.value, path })
    const prefix = root.value === '/' ? '/' : root.value + '/'
    if (full.startsWith(prefix)) return markFor(status.value.files.get(full.slice(prefix.length)))
  }

  return {
    repositories, parent, select, selected, scanning, discoveryError, incomplete, refresh,
    directories, saved, trustError, status, counts, statusError, reading, retryStatus, fileMark,
  }
}
