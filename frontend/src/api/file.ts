import { fileErrors, type DirectoryRequest } from './directory.ts'

export const textEncodings = ['utf-8', 'utf-16le', 'utf-16be', 'gbk', 'gb18030'] as const
export type TextEncoding = (typeof textEncodings)[number]

export function isTextEncoding(value: unknown): value is TextEncoding {
  return textEncodings.some(encoding => encoding === value)
}

export interface FileMetadata {
  modified: number // Unix milliseconds
  size: number // Original byte length, including any BOM
}

interface FileResponse extends FileMetadata {
  text: string
  encoding: TextEncoding
  bom: boolean
  hadReplacement: boolean
  suspect?: boolean
}

export interface FileContent extends FileResponse {
  etag: string
  manual: boolean
}

export interface UnsupportedFile extends FileMetadata {
  error: 'binary' | 'tooLarge'
}

const readErrors = [...fileErrors, 'changed'] as const
export type FileReadError = (typeof readErrors)[number]

interface FileFailure {
  error: FileReadError
}

export async function readFile(
  { root, path }: Required<DirectoryRequest>,
  signal: AbortSignal,
  encoding?: TextEncoding,
  cached?: FileContent,
): Promise<FileContent | UnsupportedFile | FileReadError | 'notModified' | 'unauthenticated' | 'unavailable' | 'connection'> {
  try {
    // The weak tag describes the disk file, independently of how we decoded it.
    const etag = (cached?.manual ? cached.encoding : undefined) === encoding ? cached?.etag : undefined
    const url = `/api/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    const response = await fetch(encoding ? url + '&encoding=' + encoding : url, {
      headers: etag ? { 'If-None-Match': etag } : {},
      redirect: 'manual',
      cache: 'no-store',
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    if (response.status === 304 && etag) return 'notModified'
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
    if (!response.ok) {
      const failure: FileFailure | UnsupportedFile = await response.json()
      if (failure?.error === 'binary' || failure?.error === 'tooLarge') {
        if (!Number.isSafeInteger(failure.size) || !Number.isInteger(failure.modified)) return 'unavailable'
        return failure
      }
      return readErrors.includes(failure?.error) ? failure.error : 'unavailable'
    }
    const file: FileResponse = await response.json()
    const etagHeader = response.headers.get('ETag')
    if (!etagHeader || typeof file?.text !== 'string' || !isTextEncoding(file.encoding) ||
      (encoding && file.encoding !== encoding) || !Number.isSafeInteger(file.size) ||
      !Number.isInteger(file.modified) || typeof file.bom !== 'boolean' ||
      typeof file.hadReplacement !== 'boolean') return 'unavailable'
    return { ...file, etag: etagHeader, manual: !!encoding }
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof URIError) return 'invalidPath'
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
