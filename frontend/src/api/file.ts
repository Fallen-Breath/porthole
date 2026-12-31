import { fileErrors, type DirectoryRequest, type FileError } from './directory.ts'
import { decodeText, guessEncoding, type DecodedText, type TextEncoding } from './encoding.ts'
import type { SegmentMetadata } from './segment.ts'

export { isTextEncoding, textEncodings, type TextEncoding } from './encoding.ts'

export interface FileMetadata {
  modified: number // Unix milliseconds
  size: number // Original byte length, including any BOM
}

// Mirrors the server's manual limit for the menu. The server checks the
// file again when it is opened and as it grows during the read.
export const fullReadLimit = 64 * 1024 * 1024

export interface FileBytes extends FileMetadata {
  fullRead?: boolean
  bytes: Uint8Array<ArrayBuffer>
  etag: string | null // A length change during the read rules out reuse.
}

export interface FileContent extends FileBytes, DecodedText {
  encoding: TextEncoding
  manual: boolean
}

interface BinaryFile extends FileBytes {
  error: 'binary'
}

export type UnsupportedFile = BinaryFile | (FileMetadata & { error: 'binary'; etag: string | null })

export interface FileHead {
  etag: string | null
  head: SegmentMetadata
  bytes: Uint8Array
}

interface FileFailure {
  error: FileError | 'changed' | 'tooLarge'
}

export function contentMetadata<T>(response: Response): T | undefined {
  if (response.headers.get('Content-Type') !== 'application/octet-stream') return
  const header = response.headers.get('X-Porthole-Metadata')
  if (header) return JSON.parse(header)
}

export function decodeFile({ bytes, etag, size, modified, fullRead }: FileBytes, choice?: TextEncoding): FileContent | BinaryFile {
  const file = { bytes, etag, size, modified, fullRead }
  // A large file initially uses a prefix to guess its encoding. Reading
  // the rest should not turn a stray NUL far into a log into a binary file.
  const sample = bytes.length > 1024 * 1024 ? bytes.subarray(0, 64 * 1024) : bytes
  const encoding = choice ?? guessEncoding(sample, sample.length === bytes.length)
  if (!encoding) return { ...file, error: 'binary' }
  return { ...file, ...decodeText(bytes, encoding), encoding, manual: !!choice }
}

export type ReadProgress = (percent: number) => void

// Fetch has already decompressed these chunks. Content-Length may refer
// to the compressed response, but metadata.size counts original bytes.
async function fullBytes(response: Response, size: number, progress: ReadProgress) {
  if (!response.body || size < 0 || size > fullReadLimit) return
  const reader = response.body.getReader()
  const bytes = new Uint8Array(size)
  let received = 0
  progress(0)
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return received === size ? bytes : undefined
    if (received + value.byteLength > size) {
      await reader.cancel()
      return
    }
    bytes.set(value, received)
    received += value.byteLength
    progress(Math.floor(received * 100 / size))
  }
}

type FileRead =
  | { encoding?: TextEncoding; etag?: string | null; full?: false }
  | { full: true; progress: ReadProgress }

export async function readFile(
  { root, path }: Required<DirectoryRequest>, signal: AbortSignal, request: FileRead,
): Promise<FileBytes | FileHead | FileFailure['error'] | 'notModified' | 'unauthenticated' | 'unavailable' | 'connection'> {
  try {
    let url = `/api/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    const etag = request.full ? undefined : request.etag
    if (request.full) url += '&full=1'
    else if (request.encoding) url += '&encoding=' + request.encoding
    const response = await fetch(url, {
      headers: etag ? { 'If-None-Match': etag } : {},
      redirect: 'manual',
      cache: 'no-store',
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    if (response.status === 304 && etag) return 'notModified'
    if (!response.ok) {
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
      const failure: FileFailure = await response.json()
      const reason = failure?.error
      return reason === 'changed' || reason === 'tooLarge' || fileErrors.includes(reason) ? reason : 'unavailable'
    }
    const file = contentMetadata<FileMetadata | SegmentMetadata>(response)
    if (!file || !Number.isSafeInteger(file.size) || !Number.isInteger(file.modified)) return 'unavailable'
    const tag = response.headers.get('ETag')
    if ('start' in file) {
      if (request.full) return 'unavailable'
      return { head: file, etag: tag, bytes: new Uint8Array(await response.arrayBuffer()) }
    }
    const bytes = request.full ? await fullBytes(response, file.size, request.progress)
      : new Uint8Array(await response.arrayBuffer())
    if (!bytes || bytes.length !== file.size) return 'unavailable'
    return { ...file, bytes, etag: tag, fullRead: request.full }
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof URIError) return 'invalidPath'
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
