import { computed, onScopeDispose, reactive, ref, shallowRef, watch } from 'vue'

import {
  changeRecentDirectories, readRecentDirectories, requestFavorites,
  type Favorite, type FavoriteChange, type HistoryEdit, type RecentDirectory,
} from '../api/locations'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'
import { useNotices } from '../notices'

function signIn() {
  if (session.state !== 'expired') session.expire()
  if (session.state === 'expired') session.prompt = true
}

function matches(items: Favorite[], change: FavoriteChange) {
  if (change.action === 'order') {
    const positions = new Map(change.paths.map((path, i) => [path, i]))
    let previous = -1
    for (const { path } of items) {
      const position = positions.get(path)
      if (position === undefined) continue
      if (position <= previous) return false
      previous = position
    }
    return true
  }
  const item = items.find(item => item.path === change.path)
  if (change.action === 'edit') return item?.name === change.name && item.color === change.color
  return !!item === (change.action === 'add')
}

export type SaveError = 'saveFailed' | 'saveUnknown' | 'favoriteRemoved'
type QuickChange = Exclude<FavoriteChange, { action: 'edit' }>

export function useFavorites() {
  const notices = useNotices()
  const items = shallowRef<Favorite[]>()
  const byPath = computed(() => new Map(items.value?.map(item => [item.path, item])))
  const loadFailed = ref(false)
  const saving = shallowRef<FavoriteChange>()
  let current: AbortController | undefined

  function stop() {
    current?.abort()
    current = undefined
    if (!items.value) loadFailed.value = true
    saving.value = undefined
  }

  onScopeDispose(stop)
  watch(() => session.state, state => {
    if (state === 'expired') stop()
  })

  async function load() {
    if (current) return
    if (session.state === 'expired') return signIn()
    current = new AbortController()
    const { signal } = current
    const result = await requestFavorites(signal)
    if (signal.aborted) return
    current = undefined
    loadFailed.value = typeof result === 'string'
    if (result === 'unauthenticated') signIn()
    else if (typeof result !== 'string') items.value = result
  }

  async function save(change: FavoriteChange): Promise<SaveError | undefined> {
    if (session.state === 'expired') {
      signIn()
      return 'saveFailed'
    }
    current?.abort()
    current = new AbortController()
    const { signal } = current
    saving.value = change
    const result = await requestFavorites(signal, change)
    if (signal.aborted) return 'saveUnknown'

    // The write may have committed even when we lost its response. Only repeat the read.
    const latest = typeof result === 'string' && result !== 'unauthenticated'
      ? await requestFavorites(signal)
      : result
    if (signal.aborted) return 'saveUnknown'
    current = undefined
    saving.value = undefined
    if (typeof latest === 'string') {
      if (latest === 'unauthenticated') signIn()
      return result === 'unauthenticated' ? 'saveFailed' : 'saveUnknown'
    }
    items.value = latest
    loadFailed.value = false
    if (typeof result === 'string' && !matches(latest, change)) {
      return result === 'removed' ? 'favoriteRemoved' : 'saveFailed'
    }
  }

  async function quickSave(change: QuickChange) {
    if (saving.value) return
    if (session.state === 'expired') return signIn()
    const id = change.action === 'order' ? 'order' : 'favorite:' + change.path
    const error = await save(change)
    if (!error) return notices.close(id)
    notices.show(id, {
      message: (error === 'saveUnknown' ? 'favoriteUnknown.' : 'favoriteError.') + change.action,
      path: change.action === 'order' ? undefined : displayPath(change.path),
      retry: () => quickSave(change),
      resolved: () => !!items.value && matches(items.value, change),
    })
  }

  function toggle(path: string) {
    if (!items.value) return load()
    return quickSave({ action: byPath.value.has(path) ? 'remove' : 'add', path })
  }

  function move(index: number, offset: number) {
    const paths = items.value!.map(item => item.path)
    paths.splice(index + offset, 0, ...paths.splice(index, 1))
    return quickSave({ action: 'order', paths })
  }

  return reactive({ items, byPath, load, loadFailed, saving, toggle, move, save })
}

export type Favorites = ReturnType<typeof useFavorites>

export function useRecentDirectories() {
  const notices = useNotices()
  const items = shallowRef<RecentDirectory[]>()
  const loadFailed = ref(false)
  const saving = ref(false)
  let reading: AbortController | undefined
  let editing: AbortController | undefined
  const visits = new Map<string, AbortController>()
  let writes = Promise.resolve()

  function stop() {
    reading?.abort()
    editing?.abort()
    for (const visit of visits.values()) visit.abort()
    visits.clear()
  }

  onScopeDispose(stop)
  watch(() => session.state, state => {
    if (state !== 'expired') return
    stop()
    if (!items.value) loadFailed.value = true
    if (saving.value) notices.show('history', { message: 'historyError.unknown' })
    saving.value = false
  })

  async function load() {
    if (session.state === 'expired') return signIn()
    reading?.abort()
    reading = new AbortController()
    const { signal } = reading
    const before = items.value
    const result = await readRecentDirectories(signal)
    if (signal.aborted) return
    loadFailed.value = typeof result === 'string'
    if (result === 'unauthenticated') signIn()
    else if (typeof result !== 'string') {
      // A write finished while this snapshot was being read.
      if (items.value !== before) return void load()
      items.value = result
    }
  }

  function recordOpen(path: string) {
    reading?.abort()
    visits.get(path)?.abort()
    const visit = new AbortController()
    visits.set(path, visit)

    // Only later visits wait behind earlier writes. The page and its controls stay usable.
    writes = writes.then(async () => {
      if (visit.signal.aborted) return
      const result = await changeRecentDirectories(visit.signal, { action: 'open', path })
      if (visit.signal.aborted) return
      visits.delete(path)
      if (result === 'unauthenticated') session.expire()
      else if (typeof result === 'string') notices.show('visit', { message: 'historyError.open' })
      else {
        // The homepage may already have observed a newer visit from another device.
        const list = items.value ?? []
        if (list.some(item => item.path === path && item.openedAt >= result.openedAt)) return
        items.value = [result, ...list.filter(item => item.path !== path)].sort((a, b) => b.openedAt - a.openedAt)
      }
    })
  }

  function update(change: HistoryEdit) {
    if (saving.value) return
    if (session.state === 'expired') return signIn()
    reading?.abort()
    for (const [path, visit] of visits) {
      if (change.action === 'clear' || change.path === path) {
        visit.abort()
        visits.delete(path)
      }
    }
    editing = new AbortController()
    saving.value = true
    notices.close('history')
    const { signal } = editing
    const submission = submit(change, signal).finally(() => {
      if (!signal.aborted) saving.value = false
    })
    writes = Promise.all([writes, submission]).then(() => {})
  }

  async function submit(change: HistoryEdit, signal: AbortSignal) {
    const result = await changeRecentDirectories(signal, change)
    if (signal.aborted) return
    if (result === 'unauthenticated') return signIn()
    if (result !== 'ok') {
      const latest = await readRecentDirectories(signal)
      if (signal.aborted) return
      if (latest === 'unauthenticated') return signIn()
      if (typeof latest === 'string') return notices.show('history', { message: 'historyError.unknown' })
      if (change.action === 'clear' ? latest.length : latest.some(item => item.path === change.path)) {
        return notices.show('history', { message: 'historyError.' + change.action })
      }
    }
    // A verification read only confirms this edit. Other visits can finish during it.
    items.value = change.action === 'clear' ? [] : items.value?.filter(item => item.path !== change.path)
  }

  return reactive({ items, load, loadFailed, saving, recordOpen, update })
}

export type RecentDirectories = ReturnType<typeof useRecentDirectories>
