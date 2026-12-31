import type { DirectoryRequest } from './directory'

export async function checkDownload({ root, path }: Required<DirectoryRequest>, signal: AbortSignal) {
  const url = `/api/download?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
  try {
    const result = await fetch(url, { method: 'HEAD', signal, cache: 'no-store', redirect: 'manual' })
    if (result.status === 401) return 'unauthenticated'
    if (result.status === 403) return 'permissionDenied'
    if (result.status === 404) return 'notFound'
    if (result.status === 400 || result.status === 409) return 'invalidPath'
    if (!result.ok || !result.headers.get('Content-Disposition')?.startsWith('attachment')) return 'unavailable'
    return { url }
  } catch {
    signal.throwIfAborted()
    return 'connection'
  }
}
