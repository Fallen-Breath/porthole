import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'

import { checkTrust, discover, type Repository, type TrustedDirectory, type TrustStatus } from '../api/git'
import { session } from '../auth/session'
import { absolutePath, relativePath } from '../files/directory'
import { updateState, updatesUnavailable, watchTarget } from '../updates'
import { markFor } from './status'
import { useWorkspaceStatus } from './workspaceStatus'

function sameDirectories(a: TrustedDirectory[], b: TrustedDirectory[]) {
  return a.length === b.length && a.every((dir, i) => dir.path === b[i]!.path && dir.scope === b[i]!.scope)
}

export function useRepositories(
  folder: string, paths: Ref<string[]>, reading: Ref<Set<string>>, visible: Ref<boolean>,
  linkedRoot: Ref<string | undefined>, initialPath?: string,
) {
  const actualFolder = ref(folder)
  const ready = computed(() => session.state === 'authenticated' || session.state === 'disabled')
  const repositories = shallowRef<Repository[]>([])
  const parent = shallowRef<Repository>()
  const directories = shallowRef<TrustedDirectory[]>()
  const checked = shallowRef<Repository[]>([])
  const selection = ref('')
  const selected = computed(() => find(selection.value))
  const scanned = new Set<string>()
  const visited = new Set<string>()
  const scanning = shallowRef<{ controller: AbortController; refreshPath?: string }>()
  const discoveryError = ref('')
  const incomplete = ref(false)
  const trustError = ref('')
  const checkingTrust = ref(false)
  const recheck = ref(0)

  function readFailed(error: string) {
    if (error === 'unauthenticated') return visible.value ? session.requestLogin() : session.expire()
    if (error === 'changed' || error === 'untrusted') recheck.value++
  }

  const workspace = useWorkspaceStatus(selected, ready, readFailed, update)
  const refreshing = computed(() =>
    !!scanning.value || workspace.reading.value || (!!trustError.value && checkingTrust.value),
  )

  function select(repo: Repository) {
    selection.value = repo.path
    if (repo.access === 'trusted' && session.state === 'expired') session.requestLogin()
  }

  function find(path: string) {
    return parent.value?.path === path ? parent.value : repositories.value.find(repo => repo.path === path)
  }

  function accessFor(path: string, root: string) {
    // An open tab can outlive the discovery that found its repository.
    const repo = find(path) ?? checked.value.find(item => item.path === path)
    if (repo) return repo.root === root ? repo.access : 'unavailable'
    if (!scanning.value && !discoveryError.value) return 'unavailable'
  }

  function repositoryFor(root: string) {
    return parent.value?.root === root ? parent.value : repositories.value.find(repo => repo.root === root)
  }

  function update(repo: Repository) {
    if (repo.path === parent.value?.path) parent.value = repo
    else repositories.value = repositories.value.map(item => item.path === repo.path ? repo : item)
  }

  function stopScan() {
    scanning.value?.controller.abort()
    scanning.value = undefined
  }

  async function scan(refreshPath?: string) {
    if (scanning.value || !ready.value) return
    const folders = [...visited].filter(folder => !scanned.has(folder))
    if (!folders.length) return
    const controller = new AbortController()
    scanning.value = { controller, refreshPath }
    const full = folders.includes('')
    const worktree = full ? linkedRoot.value : undefined
    const before = directories.value
    const result = await discover(folder, folders, controller.signal, worktree)
    if (controller.signal.aborted) return
    scanning.value = undefined
    if (result === 'unauthenticated') return readFailed(result)
    if (typeof result === 'string') {
      discoveryError.value = result
      // Discovering another folder later cannot make this workspace's old result current.
      if (refreshPath && refreshPath === selection.value && workspace.status.value) workspace.error.value ||= result
      return
    }

    discoveryError.value = ''
    // An access check can learn of a rule change before even the first discovery returns.
    if (directories.value && directories.value !== before && !sameDirectories(directories.value, result.directories)) {
      return rescan(refreshPath)
    }
    // A newly opened file may be the first indication that the root link moved.
    if (!full && result.root !== actualFolder.value) return rescan()
    const found = new Map((full ? [] : repositories.value).map(repo => [repo.path, repo]))
    for (const repo of result.repositories) found.set(repo.path, repo)
    repositories.value = [...found.values()]
    if (full) {
      actualFolder.value = result.root
      parent.value = result.parent
      directories.value = result.directories
      trustError.value = ''
    }
    incomplete.value = result.incomplete || (!full && incomplete.value)
    if (initialPath) selection.value = initialPath
    initialPath = undefined
    // Keep discovered paths for refresh, even if the link was cancelled meanwhile.
    if (worktree) {
      const linked = repositoryFor(worktree)
      const path = linked && relativePath(folder, linked.path)
      if (path?.includes('/')) {
        visited.add(path)
        scanned.add(path)
      }
    }
    if (linkedRoot.value) {
      selection.value = repositoryFor(linkedRoot.value)?.path ?? ''
    } else if (!selected.value) {
      selection.value = found.has(folder) ? folder : found.size === 1 ? repositories.value[0]!.path : ''
    }
    for (const folder of folders) scanned.add(folder)
    if (refreshPath && refreshPath === selection.value) workspace.retry()
    if (scanned.size < visited.size) void scan()
  }

  // A permissions change can replace a scan while a manual refresh is waiting for it.
  function rescan(refreshPath = scanning.value?.refreshPath) {
    stopScan()
    scanned.clear()
    void scan(refreshPath)
  }

  function refresh() {
    if (refreshing.value) return
    if (!ready.value) return session.requestLogin()
    rescan(selection.value)
  }

  function retryLookup() {
    if (refreshing.value) return
    if (ready.value && trustError.value && !discoveryError.value && !workspace.error.value) recheck.value++
    else refresh()
  }

  watch([paths, ready], ([folders, active]) => {
    for (const folder of folders) visited.add(folder)
    if (!active) return stopScan()
    void scan()
  }, { immediate: true })
  onScopeDispose(stopScan)

  function saved(result: TrustStatus) {
    directories.value = result.directories
    if (result.repository) {
      update(result.repository)
      select(result.repository)
      workspace.retry()
    }
    // Discard any check started before this write, even if the selection didn't change.
    recheck.value++
    rescan()
  }

  const interested = computed(() => visible.value || selected.value?.access === 'trusted' || reading.value.size > 0)
  watch(interested, (needed, _, cleanup) => {
    if (needed) cleanup(watchTarget({ kind: 'trust' }, async () => { recheck.value++ }))
  }, { immediate: true })

  // Checking access never starts a Git process. Poll only while notifications or the last check failed.
  const canCheck = computed(() => interested.value && ready.value && (updateState.value === 'ready' || updatesUnavailable.value))
  watch([selection, canCheck, recheck], ([path, active, checkId], _, cleanup) => {
    if (!active) return
    const controller = new AbortController()
    let timer: number | undefined
    cleanup(() => {
      controller.abort()
      window.clearTimeout(timer)
      checkingTrust.value = false
    })

    async function check() {
      checkingTrust.value = true
      const targets = new Set(reading.value)
      if (path) targets.add(path)
      const status = await checkTrust([...targets], controller.signal)
      if (controller.signal.aborted || checkId !== recheck.value) return
      checkingTrust.value = false
      if (status === 'unauthenticated') return session.expire()
      if (typeof status === 'string') {
        trustError.value = status
      } else {
        trustError.value = ''
        const previous = directories.value
        directories.value = status.directories
        checked.value = status.repositories
        let moved = false
        for (const repo of status.repositories) {
          const known = find(repo.path)
          if (!known) continue
          if (repo.root !== known.root) moved = true
          if (repo.root !== known.root || repo.access !== 'trusted' || known.access !== 'trusted') update(repo)
        }
        if (moved || (previous && !sameDirectories(previous, status.directories))) rescan()
      }
      if (updatesUnavailable.value || trustError.value) timer = window.setTimeout(check, 10_000)
    }
    void check()
  }, { immediate: true })

  const changedFolders = computed(() => {
    const repo = selected.value
    const status = workspace.status.value
    const folders = new Set<string>()
    if (repo?.access !== 'trusted' || !status) return folders

    // The file tree can also show folders above the repository root.
    for (const change of status.files.values()) {
      if (!markFor(change)) continue
      const path = absolutePath({ root: repo.root, path: change.path })
      for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
        const parent = path.slice(0, end)
        if (folders.has(parent)) break
        folders.add(parent)
      }
    }
    return folders
  })

  function fileMark(path: string, folderPath?: string) {
    const repo = selected.value
    if (repo?.access !== 'trusted') return
    const full = absolutePath({ root: actualFolder.value, path })
    const prefix = repo.root === '/' ? '/' : repo.root + '/'
    if (full.startsWith(prefix)) {
      const mark = markFor(workspace.status.value?.files.get(full.slice(prefix.length)))
      if (mark) return mark
    }
    // A compact row covers the entire subtree of its first folder.
    if (folderPath && changedFolders.value.has(absolutePath({ root: actualFolder.value, path: folderPath }))) return 'folder'
  }

  return {
    actualFolder, repositories, parent, select, selected, accessFor, scanning, discoveryError, incomplete, refresh, refreshing,
    directories, saved, trustError, retryLookup, workspace, fileMark, readFailed, ready, repositoryFor,
  }
}
