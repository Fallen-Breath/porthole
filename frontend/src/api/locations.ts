export const colors = ['teal', 'blue', 'amber', 'violet', 'slate'] as const

export interface Favorite {
  path: string
  name: string
  color: (typeof colors)[number]
}

export type FavoriteChange =
  | { action: 'add' | 'remove'; path: string }
  | ({ action: 'edit' } & Favorite)
  | { action: 'order'; paths: string[] }

export interface RecentDirectory {
  path: string
  openedAt: number // Unix milliseconds
}

export type HistoryEdit = { action: 'remove'; path: string } | { action: 'clear' }
type RecentChange = { action: 'open'; path: string } | HistoryEdit

async function request(
  endpoint: string,
  signal: AbortSignal,
  change?: FavoriteChange | RecentChange,
) {
  return fetch(endpoint, {
    method: change ? 'POST' : 'GET',
    headers: change ? { 'Content-Type': 'application/json', 'X-Porthole-Request': '1' } : {},
    body: JSON.stringify(change),
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
}

export async function requestFavorites(signal: AbortSignal, change?: FavoriteChange) {
  try {
    const response = await request('/api/favorites', signal, change)
    if (response.status === 401) return 'unauthenticated'
    if (response.status === 409) return 'removed'
    if (!response.ok) return 'unavailable'
    const list: { favorites: Favorite[] } = await response.json()
    return Array.isArray(list?.favorites) ? list.favorites : 'unavailable'
  } catch {
    return 'connection'
  }
}

export async function readRecentDirectories(signal: AbortSignal) {
  try {
    const response = await request('/api/recent-directories', signal)
    if (response.status === 401) return 'unauthenticated'
    if (!response.ok) return 'unavailable'
    const list: { directories: RecentDirectory[] } = await response.json()
    return Array.isArray(list?.directories) ? list.directories : 'unavailable'
  } catch {
    return 'connection'
  }
}

export async function changeRecentDirectories(signal: AbortSignal, change: RecentChange) {
  try {
    const response = await request('/api/recent-directories', signal, change)
    if (response.status === 401) return 'unauthenticated'
    if (change.action === 'open' && response.ok) {
      const record: RecentDirectory = await response.json()
      return record?.path === change.path && typeof record.openedAt === 'number' ? record : 'unavailable'
    }
    return response.status === 204 ? 'ok' : 'unavailable'
  } catch {
    return 'connection'
  }
}
