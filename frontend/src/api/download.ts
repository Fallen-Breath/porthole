import type { DirectoryRequest } from './directory'

// Check before handing the stream to the browser. A native download cannot
// report an expired session or a missing file back to the current view.
export async function prepareDownload({ root, path }: Required<DirectoryRequest>, signal: AbortSignal) {
  const url = `/api/download?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
  try {
    const result = await fetch(url, { method: 'HEAD', signal, cache: 'no-store', redirect: 'manual' })
    if (result.status === 401) return 'unauthenticated'
    if (result.status === 403) return 'folderError.permissionDenied'
    if (result.status === 404) return 'folderError.notFound'
    if (!result.ok || !result.headers.get('Content-Disposition')?.startsWith('attachment')) return 'downloadFailed'
    return { url }
  } catch {
    signal.throwIfAborted()
    return 'folderError.connection'
  }
}
