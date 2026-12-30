import { fileErrors, type DirectoryRequest, type FileError } from './directory.ts'
import { decodeText, guessEncoding, type DecodedText, type TextEncoding } from './encoding.ts'

export { isTextEncoding, textEncodings, type TextEncoding } from './encoding.ts'

export interface FileMetadata {
  modified: number // Unix milliseconds
  size: number // Original byte length, including any BOM
}

interface FileBytes extends FileMetadata {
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

interface OversizedFile extends FileMetadata {
  error: 'tooLarge'
}

export type UnsupportedFile = BinaryFile | OversizedFile

interface FileFailure {
  error: FileError
}

export function contentMetadata<T>(response: Response): T | undefined {
  if (response.headers.get('Content-Type') !== 'application/octet-stream') return
  const header = response.headers.get('X-Porthole-Metadata')
  if (header) return JSON.parse(header)
}

export function decodeFile({ bytes, etag, size, modified }: FileBytes, choice?: TextEncoding): FileContent | BinaryFile {
  const file = { bytes, etag, size, modified }
  const encoding = choice ?? guessEncoding(bytes, true)
  if (!encoding) return { ...file, error: 'binary' }
  return { ...file, ...decodeText(bytes, encoding), encoding, manual: !!choice }
}

export async function readFile(
  { root, path }: Required<DirectoryRequest>,
  signal: AbortSignal,
  getEncoding: () => TextEncoding | undefined,
  cached?: FileContent | BinaryFile,
): Promise<FileContent | UnsupportedFile | FileError | 'notModified' | 'unauthenticated' | 'unavailable' | 'connection'> {
  try {
    const url = `/api/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    const response = await fetch(url, {
      headers: cached?.etag ? { 'If-None-Match': cached.etag } : {},
      redirect: 'manual',
      cache: 'no-store',
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    // The encoding can change in either pane while a read is in flight.
    if (response.status === 304 && cached?.etag) {
      const encoding = getEncoding()
      const previous = 'manual' in cached && cached.manual ? cached.encoding : undefined
      return encoding === previous ? 'notModified' : decodeFile(cached, encoding)
    }
    if (!response.ok) {
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
      const failure: FileFailure | OversizedFile = await response.json()
      if (failure?.error === 'tooLarge') {
        if (!Number.isSafeInteger(failure.size) || !Number.isInteger(failure.modified)) return 'unavailable'
        return failure
      }
      return fileErrors.includes(failure?.error) ? failure.error : 'unavailable'
    }
    const file = contentMetadata<FileMetadata>(response)
    if (!file || !Number.isSafeInteger(file.size) || !Number.isInteger(file.modified)) return 'unavailable'
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== file.size) return 'unavailable'
    return decodeFile({ ...file, bytes, etag: response.headers.get('ETag') }, getEncoding())
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof URIError) return 'invalidPath'
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
