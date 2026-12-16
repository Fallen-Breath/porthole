import { fileErrors, type DirectoryRequest } from './directory'

export interface FileContent {
  text: string
  version: string
  modified: number // Unix milliseconds
  size: number
}

const readErrors = [...fileErrors, 'changed', 'binary', 'encoding', 'tooLarge'] as const
export type FileReadError = (typeof readErrors)[number]

interface FileFailure {
  error: FileReadError
  size?: number
}

export async function readFile(
  { root, path }: Required<DirectoryRequest>,
  signal: AbortSignal,
  version?: string,
): Promise<FileContent | 'unchanged' | 'unauthenticated' | 'unavailable' | 'connection' | FileFailure> {
  try {
    const url = `/api/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    const response = await fetch(url, {
      headers: version ? { 'If-None-Match': version } : {},
      redirect: 'manual',
      cache: 'no-store',
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    if (response.status === 304 && version) return 'unchanged'
    const type = response.headers.get('Content-Type')
    if (!response.ok) {
      if (!type?.startsWith('application/json')) return 'unavailable'
      const failure: FileFailure = await response.json()
      return readErrors.includes(failure?.error) ? failure : 'unavailable'
    }
    if (response.status !== 200 || !type?.startsWith('text/plain')) return 'unavailable'
    const tag = response.headers.get('ETag')
    const modified = response.headers.get('X-File-Modified')
    if (!tag || !modified || !Number.isInteger(Number(modified))) return 'unavailable'
    const bytes = await response.arrayBuffer()
    // Preserve even the leading BOM for the reader's encoding and position mapping.
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
    return { text, version: tag, modified: Number(modified), size: bytes.byteLength }
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof URIError) return { error: 'invalidPath' }
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
