export interface DirectoryRequest {
  root: string
  path?: string
}

const fileErrors = [
  'invalidPath',
  'notFound',
  'permissionDenied',
  'notDirectory',
  'cycle',
  'tooManyLinks',
  'readFailed',
] as const

export type FileError = (typeof fileErrors)[number]

export interface DirectoryEntry {
  name: string
  // Resolved links use the target's attributes. A failed stat can leave only the name.
  info: {
    kind: 'file' | 'directory' | 'symlink' | 'other'
    size: number
    modified: number // Unix milliseconds
  } | null
  // The link itself can be usable even when its target path can't be displayed.
  link?: { target?: string }
  error?: FileError
}

export interface DirectoryListing {
  entries: DirectoryEntry[]
  incomplete: boolean
}

interface DirectoryFailure {
  error: FileError
}

export async function readDirectory(
  { root, path = '' }: DirectoryRequest,
  signal: AbortSignal,
): Promise<DirectoryListing | FileError | 'unauthenticated' | 'unavailable' | 'connection'> {
  try {
    const query = `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    const response = await fetch(`/api/directory?${query}`, {
      redirect: 'manual',
      cache: 'no-store',
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
    if (!response.ok) {
      const failure: DirectoryFailure = await response.json()
      return fileErrors.includes(failure?.error) ? failure.error : 'unavailable'
    }
    const listing: DirectoryListing = await response.json()
    if (!Array.isArray(listing?.entries) || typeof listing.incomplete !== 'boolean') return 'unavailable'
    return listing
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof URIError) return 'invalidPath'
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
