import { fileErrors, type DirectoryRequest } from './directory'

export interface FileMetadata {
  modified: number // Unix milliseconds
  size: number
}

export interface FileContent extends FileMetadata {
  text: string
  etag: string
}

export interface UnsupportedFile extends FileMetadata {
  error: 'binary' | 'encoding' | 'tooLarge'
}

const readErrors = [...fileErrors, 'changed'] as const
export type FileReadError = (typeof readErrors)[number]

interface FileFailure {
  error: FileReadError | UnsupportedFile['error']
  size?: number
}

export async function readFile(
  { root, path }: Required<DirectoryRequest>,
  signal: AbortSignal,
  etag?: string,
): Promise<FileContent | UnsupportedFile | FileReadError | 'notModified' | 'unauthenticated' | 'unavailable' | 'connection'> {
  try {
    const url = `/api/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    const response = await fetch(url, {
      headers: etag ? { 'If-None-Match': etag } : {},
      redirect: 'manual',
      cache: 'no-store',
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    if (response.status === 304 && etag) return 'notModified'
    const type = response.headers.get('Content-Type')
    const modified = Number(response.headers.get('X-File-Modified') ?? NaN)
    if (!response.ok) {
      if (!type?.startsWith('application/json')) return 'unavailable'
      const failure: FileFailure = await response.json()
      const error = failure?.error
      if (error === 'binary' || error === 'encoding' || error === 'tooLarge') {
        if (failure.size === undefined || !Number.isInteger(modified)) return 'unavailable'
        return { error, size: failure.size, modified }
      }
      return readErrors.includes(error) ? error : 'unavailable'
    }
    if (response.status !== 200 || !type?.startsWith('text/plain')) return 'unavailable'
    const tag = response.headers.get('ETag')
    if (!tag || !Number.isInteger(modified)) return 'unavailable'
    const bytes = await response.arrayBuffer()
    // Preserve even the leading BOM for the reader's encoding and position mapping.
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
    return { text, etag: tag, modified, size: bytes.byteLength }
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof URIError) return 'invalidPath'
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
