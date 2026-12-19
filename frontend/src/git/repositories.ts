import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { checkTrust, discover, readHead, type Head, type Repository } from '../api/git'
import { session } from '../auth/session'

export function useRepositories(props: { root: string; folders: string[]; visible: boolean }) {
  const ready = computed(() => session.state === 'authenticated' || session.state === 'disabled')
  const repositories = shallowRef<Repository[]>([])
  const parent = shallowRef<Repository>()
  const directories = shallowRef<string[]>()
  const selection = ref('')
  const selected = computed(() => repositories.value.find(repo => repo.path === selection.value)
    ?? (parent.value?.path === selection.value ? parent.value : undefined))
  const scanned = new Set<string>()
  const visited = new Set<string>()
  const scanning = shallowRef<AbortController>()
  const discoveryError = ref('')
  const incomplete = ref(false)
  const refreshHead = ref(0)

  function retryHead() {
    refreshHead.value++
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

  async function scan(reloadHead = false) {
    if (scanning.value || !ready.value) return
    const folders = [...visited].filter(folder => !scanned.has(folder))
    if (!folders.length) return
    const controller = new AbortController()
    scanning.value = controller
    const result = await discover(props.root, folders, controller.signal)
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
      parent.value = result.parent
      directories.value = result.directories
    }
    incomplete.value = result.incomplete || (!full && incomplete.value)
    if (!selected.value) {
      selection.value = found.has(props.root) ? props.root : found.size === 1 ? repositories.value[0]!.path : ''
    }
    for (const folder of folders) scanned.add(folder)
    if (reloadHead) retryHead()
    if (scanned.size < visited.size) void scan()
  }

  function rescan(reloadHead = false) {
    stopScan()
    scanned.clear()
    void scan(reloadHead)
  }

  function refresh() {
    if (!ready.value) return session.requestLogin()
    rescan(true)
  }

  watch([() => props.folders, ready], ([folders, active]) => {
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

  function saved(paths: string[]) {
    directories.value = paths
    recheck.value++
    rescan()
  }

  // A permission check is independent of reading HEAD. It never runs Git.
  watch([selection, () => props.visible, foreground, ready, recheck], ([path, visible, active, signedIn], _, cleanup) => {
    if (!visible || !active || !signedIn) return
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
        if (repo && (repo.access !== selected.value?.access || repo.root !== selected.value?.root)) {
          update(repo)
        }
        if (previous && (previous.length !== status.directories.length ||
          previous.some((dir, index) => dir !== status.directories[index]))) rescan()
      }
      timer = window.setTimeout(check, 10_000)
    }
    void check()
  }, { immediate: true })

  const head = shallowRef<Head>()
  const headError = ref('')
  const reading = ref(false)
  const root = computed(() => selected.value?.root)
  const trusted = computed(() => selected.value?.access === 'trusted')
  const headInputs = [selection, root, trusted, () => props.visible, ready, refreshHead] as const
  watch(headInputs, ([path, actual, allowed, visible, active], old, cleanup) => {
    if (path !== old[0] || actual !== old[1]) {
      head.value = undefined
      headError.value = ''
    }
    reading.value = false
    if (!allowed || !visible || !active) return
    const controller = new AbortController()
    reading.value = true
    cleanup(() => controller.abort())
    void readHead(selected.value!, controller.signal).then(result => {
      if (controller.signal.aborted) return
      reading.value = false
      if (result === 'unauthenticated') return session.requestLogin()
      if (typeof result === 'string') {
        headError.value = result
        if (result === 'changed' || result === 'untrusted') recheck.value++
        return
      }
      headError.value = ''
      head.value = result
      update({ ...selected.value!, branch: result.branch, commit: result.commit })
    })
  })

  return {
    repositories, parent, select, selected, scanning, discoveryError, incomplete, refresh,
    directories, saved, trustError, head, headError, reading, retryHead,
  }
}
