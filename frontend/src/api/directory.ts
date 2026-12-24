export interface DirectoryRequest {
  root: string
  path?: string
}

export const fileErrors = [
  'invalidPath',
  'notFound',
  'permissionDenied',
  'notDirectory',
  'cycle',
  'tooManyLinks',
  'readFailed',
] as const

export type FileError = (typeof fileErrors)[number]

interface FileInfo {
  kind: 'file' | 'directory' | 'symlink' | 'other'
  size: number
  modified: number // Unix milliseconds
}

interface Symlink {
  target?: string
}

export interface DirectoryEntry {
  name: string
  // Resolved links use the target's attributes. A failed stat can leave only the name.
  info: FileInfo | null
  // The link itself can be usable even when its target path can't be displayed.
  link?: Symlink
  error?: FileError
}

export interface DirectoryListing {
  root?: string // The server chose the start or simplified a root containing "." or "..".
  entries: DirectoryEntry[]
  incomplete: boolean
  // An interrupted listing can omit valid names. Skipping non-UTF-8 names alone leaves this unset.
  readError?: FileError
}

interface DirectoryFailure {
  root?: string
  error: FileError
}

export async function readDirectory(
  request: DirectoryRequest | undefined,
  signal: AbortSignal,
  priority: RequestPriority = 'auto',
): Promise<DirectoryListing | DirectoryFailure | 'unauthenticated' | 'unavailable' | 'connection'> {
  try {
    const query = request ? `?root=${encodeURIComponent(request.root)}&path=${encodeURIComponent(request.path ?? '')}` : ''
    const response = await fetch(`/api/directory${query}`, {
      redirect: 'manual',
      cache: 'no-store',
      priority,
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
    if (!response.ok) {
      const failure: DirectoryFailure = await response.json()
      return fileErrors.includes(failure?.error) ? failure : 'unavailable'
    }
    const listing: DirectoryListing = await response.json()
    if (!Array.isArray(listing?.entries) || typeof listing.incomplete !== 'boolean') return 'unavailable'
    if (listing.readError !== undefined && !fileErrors.includes(listing.readError)) return 'unavailable'
    if ((!request || listing.root !== undefined) && !listing.root?.startsWith('/')) return 'unavailable'
    return listing
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof URIError) return { error: 'invalidPath' }
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
