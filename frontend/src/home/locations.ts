import { computed, onScopeDispose, reactive, ref, shallowRef, watch } from 'vue'

import { requestFavorites, type Favorite, type FavoriteChange } from '../api/locations'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'
import { useNotices } from '../notices'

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
    if (session.state === 'expired') return session.requestLogin()
    current = new AbortController()
    const { signal } = current
    const result = await requestFavorites(signal)
    if (signal.aborted) return
    current = undefined
    loadFailed.value = typeof result === 'string'
    if (result === 'unauthenticated') session.requestLogin()
    else if (typeof result !== 'string') items.value = result
  }

  async function save(change: FavoriteChange): Promise<SaveError | undefined> {
    if (session.state === 'expired') {
      session.requestLogin()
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
      if (latest === 'unauthenticated') session.requestLogin()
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
    if (session.state === 'expired') return session.requestLogin()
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
