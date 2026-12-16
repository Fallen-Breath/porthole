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

export interface RecentItem {
  path: string
  openedAt: number // Unix milliseconds
}

interface RecentDirectories {
  directories: RecentItem[]
  hasFiles: boolean
}

interface RecentFiles {
  files: RecentItem[]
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

function recentEndpoint(root?: string) {
  return root === undefined ? '/api/recent-directories' : '/api/recent-files?' + new URLSearchParams({ root })
}

export async function readRecent(signal: AbortSignal, root?: string) {
  try {
    const response = await request(recentEndpoint(root), signal)
    if (response.status === 401) return 'unauthenticated'
    if (!response.ok) return 'unavailable'
    if (root !== undefined) {
      const list: RecentFiles = await response.json()
      return Array.isArray(list?.files) ? { items: list.files, hasFiles: false } : 'unavailable'
    }
    const list: RecentDirectories = await response.json()
    return Array.isArray(list?.directories) ? { items: list.directories, hasFiles: list.hasFiles } : 'unavailable'
  } catch {
    return 'connection'
  }
}

export async function changeRecent(signal: AbortSignal, change: RecentChange, root?: string) {
  try {
    const response = await request(recentEndpoint(root), signal, change)
    if (response.status === 401) return 'unauthenticated'
    if (change.action === 'open' && response.ok) {
      const record: RecentItem = await response.json()
      return record?.path === change.path && typeof record.openedAt === 'number' ? record : 'unavailable'
    }
    return response.status === 204 ? 'ok' : 'unavailable'
  } catch {
    return 'connection'
  }
}
