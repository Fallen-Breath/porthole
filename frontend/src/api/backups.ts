export const maxBackupNameLength = 64

export interface Backup {
  name: string
  savedAt: number // Unix milliseconds
}

interface BackupList {
  backups: Backup[]
}

interface BackupContent {
  data: Record<string, unknown>
}

type SaveBackup = { action: 'save'; name: string; data: Record<string, unknown> }
type DeleteBackup = { action: 'delete'; name: string }
type RenameBackup = { action: 'rename'; name: string; newName: string }
export type BackupChange = SaveBackup | DeleteBackup | RenameBackup

export type BackupError =
  | 'unauthenticated'
  | 'connection'
  | 'unavailable'
  | 'tooLarge'
  | 'duplicate'
  | 'missing'
  | 'invalidName'

async function request<T>(
  endpoint: string,
  signal: AbortSignal,
  body?: BackupChange,
): Promise<T | BackupError> {
  try {
    const response = await fetch(endpoint, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json', 'X-Porthole-Request': '1' } : {},
      body: JSON.stringify(body),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    })
    if (response.status === 401) return 'unauthenticated'
    if (response.status === 404) return 'missing'
    if (response.status === 409) return 'duplicate'
    if (response.status === 413) return 'tooLarge'
    if (response.status === 422) return 'invalidName'
    if (!response.ok) return 'unavailable'
    return await response.json()
  } catch (cause) {
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}

export async function requestBackups(signal: AbortSignal, change?: BackupChange): Promise<Backup[] | BackupError> {
  const result = await request<BackupList>('/api/backups', signal, change)
  if (typeof result === 'string') return result
  return Array.isArray(result?.backups) ? result.backups : 'unavailable'
}

export async function requestBackup(signal: AbortSignal, name: string): Promise<Record<string, unknown> | BackupError> {
  const result = await request<BackupContent>('/api/backups?' + new URLSearchParams({ name }), signal)
  if (typeof result === 'string') return result
  const data = result?.data
  return data && typeof data === 'object' && !Array.isArray(data) ? data : 'unavailable'
}
