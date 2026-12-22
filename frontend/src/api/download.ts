import type { DirectoryRequest } from './directory'

// The download endpoint checks the same file as the reader without reading its bytes.
export async function checkDiskFile({ root, path }: Required<DirectoryRequest>, signal: AbortSignal) {
  const url = `/api/download?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
  try {
    const result = await fetch(url, { method: 'HEAD', signal, cache: 'no-store', redirect: 'manual' })
    if (result.status === 401) return 'unauthenticated'
    if (result.status === 403) return 'permissionDenied'
    if (result.status === 404) return 'notFound'
    if (result.status === 400 || result.status === 409) return 'invalidPath'
    if (!result.ok || !result.headers.get('Content-Disposition')?.startsWith('attachment')) return 'unavailable'
    return { url, etag: result.headers.get('ETag') }
  } catch {
    signal.throwIfAborted()
    return 'connection'
  }
}
