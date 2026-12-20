import { computed, onScopeDispose, reactive, ref, shallowReactive, shallowRef, watch } from 'vue'

import { changeRecent, readRecent, type HistoryEdit, type RecentItem } from './api/locations'
import { session } from './auth/session'
import { useNotices } from './notices'

// Match the server's retention limits when updating a cached list after an open.
const recentDirectoryLimit = 50
const recentFileLimit = 100

interface Visit {
  root?: string
  path: string
  controller: AbortController
}

// Lists belong to the current screen. Submitted writes outlive a switch of directory.
export function useHistory(currentRoot: () => string | undefined) {
  const notices = useNotices()
  const visits = new Set<Visit>()
  const edits = shallowReactive(new Map<string | undefined, AbortController>())
  const hasFiles = ref(false)
  let fileVisits = 0
  let writes = Promise.resolve()

  const directories = list()
  const files = list(currentRoot)

  function list(getRoot?: () => string | undefined) {
    const items = shallowRef<RecentItem[]>()
    const loadFailed = ref(false)
    const saving = computed(() => edits.has(getRoot?.()))
    const reading = shallowRef<AbortController>()
    const loading = computed(() => !!reading.value)

    function stopReading() {
      reading.value?.abort()
      reading.value = undefined
    }

    if (getRoot) watch(getRoot, () => {
      stopReading()
      items.value = undefined
      loadFailed.value = false
    }, { flush: 'sync' })

    onScopeDispose(stopReading)
    watch(() => session.state, state => {
      if (state !== 'expired') return
      stopReading()
      if (!items.value) loadFailed.value = true
    })

    async function load() {
      if (session.state === 'expired') return session.requestLogin()
      reading.value?.abort()
      reading.value = new AbortController()
      const { signal } = reading.value
      const before = items.value
      const visitsBefore = fileVisits
      const result = await readRecent(signal, getRoot?.())
      if (signal.aborted) return
      reading.value = undefined
      loadFailed.value = typeof result === 'string'
      if (result === 'unauthenticated') session.requestLogin()
      else if (typeof result !== 'string') {
        // Only changes to this list can invalidate the snapshot.
        if (items.value !== before) return void load()
        items.value = result.items
        // A file can be recorded after this snapshot even if the prior list already had files.
        if (!getRoot) hasFiles.value = result.hasFiles || fileVisits !== visitsBefore
      }
    }

    function recordOpen(path: string) {
      if (!getRoot) stopReading()
      record(getRoot?.(), path)
    }

    function update(change: HistoryEdit) {
      if (saving.value) return
      if (session.state === 'expired') return session.requestLogin()
      // A single removal can happen before the rest of the list has loaded.
      if (change.action === 'clear') stopReading()
      edit(getRoot?.(), change)
    }

    return { items, load, loading, loadFailed, saving, recordOpen, update }
  }

  function cancelVisits(scope?: { root?: string; path?: string }) {
    for (const visit of visits) {
      if (scope && scope.root !== visit.root) continue
      if (scope?.path !== undefined && scope.path !== visit.path) continue
      visit.controller.abort()
      visits.delete(visit)
    }
  }

  function stop() {
    cancelVisits()
    for (const edit of edits.values()) edit.abort()
    edits.clear()
  }

  onScopeDispose(stop)
  watch(() => session.state, state => {
    if (state !== 'expired') return
    if (edits.size) notices.show('history', { message: 'recent.error.unknown' })
    stop()
  })

  function record(root: string | undefined, path: string) {
    cancelVisits({ root, path })
    const visit = { root, path, controller: new AbortController() }
    visits.add(visit)

    // Only later visits wait for earlier writes. Browsing and edits never have to wait.
    writes = writes.then(async () => {
      const { signal } = visit.controller
      if (signal.aborted) return
      const result = await changeRecent(signal, { action: 'open', path }, root)
      if (signal.aborted) return
      visits.delete(visit)
      if (result === 'unauthenticated') return session.expire()
      if (typeof result === 'string') return notices.show('visit', { message: 'recent.error.open' })
      if (root !== undefined) {
        fileVisits++
        hasFiles.value = true
        if (root !== currentRoot()) return
      }
      const target = root === undefined ? directories : files
      const items = target.items.value ?? []
      if (items.some(item => item.path === path && item.openedAt >= result.openedAt)) return
      target.items.value = [result, ...items.filter(item => item.path !== path)]
        .sort((a, b) => b.openedAt - a.openedAt)
        .slice(0, root === undefined ? recentDirectoryLimit : recentFileLimit)
    })
  }

  function edit(root: string | undefined, change: HistoryEdit) {
    if (change.action === 'remove') cancelVisits({ root, path: change.path })
    else if (root !== undefined) cancelVisits({ root })
    else cancelVisits()
    notices.close('history')
    const controller = new AbortController()
    edits.set(root, controller)
    const submission = submit(root, change, controller.signal).finally(() => {
      if (!controller.signal.aborted) edits.delete(root)
    })
    writes = Promise.all([writes, submission]).then(() => {})
  }

  async function submit(root: string | undefined, change: HistoryEdit, signal: AbortSignal) {
    const result = await changeRecent(signal, change, root)
    if (signal.aborted) return
    if (result === 'unauthenticated') return session.requestLogin()
    if (result !== 'ok') {
      const latest = await readRecent(signal, root)
      if (signal.aborted) return
      if (latest === 'unauthenticated') return session.requestLogin()
      if (typeof latest === 'string') return notices.show('history', { message: 'recent.error.unknown' })
      const remains = change.action === 'clear'
        ? latest.items.length > 0 || latest.hasFiles
        : latest.items.some(item => item.path === change.path)
      if (remains) return notices.show('history', { message: 'recent.error.' + change.action })
    }
    if (root !== undefined && root !== currentRoot()) return
    if (change.action === 'clear' && root === undefined) {
      directories.items.value = []
      files.items.value = []
      hasFiles.value = false
    } else {
      const target = root === undefined ? directories : files
      target.items.value = change.action === 'clear' ? [] : target.items.value?.filter(item => item.path !== change.path)
    }
  }

  const hasHistory = computed(() => hasFiles.value || !!directories.items.value?.length)
  return { directories: reactive({ ...directories, hasHistory }), files: reactive(files) }
}

export type RecentDirectories = ReturnType<typeof useHistory>['directories']
export type RecentFiles = ReturnType<typeof useHistory>['files']
