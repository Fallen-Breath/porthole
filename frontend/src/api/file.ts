import { fileErrors, type DirectoryRequest, type FileError } from './directory.ts'
import { decodeText, guessEncoding, type DecodedText, type TextEncoding } from './encoding.ts'
import type { SegmentMetadata } from './segment.ts'

export { isTextEncoding, textEncodings, type TextEncoding } from './encoding.ts'

export interface FileMetadata {
  fileId: string
  fileState: string | null // A length change during a whole-file read rules out reuse.
  modified: number // Unix milliseconds
  size: number // Original byte length, including any BOM
}

// File checks, segments and positions report the attributes observed at open.
export interface FileObservation extends FileMetadata {
  fileState: string
}

export function validMetadata(file: FileMetadata) {
  return typeof file?.fileId === 'string' && file.fileId.length > 0 &&
    (file.fileState === null || (typeof file.fileState === 'string' && file.fileState.length > 0)) &&
    Number.isSafeInteger(file.size) && file.size >= 0 && Number.isInteger(file.modified)
}

// Mirrors the server's manual limit for the menu. The server checks the
// file again when it is opened and as it grows during the read.
export const fullReadLimit = 64 * 1024 * 1024

export interface FileBytes extends FileMetadata {
  fullRead?: boolean
  bytes: Uint8Array<ArrayBuffer>
}

export interface FileContent extends FileBytes, DecodedText {
  encoding: TextEncoding
  manual: boolean
  tailDigest?: string
}

interface BinaryFile extends FileBytes {
  error: 'binary'
}

export type UnsupportedFile = BinaryFile | (FileObservation & { error: 'binary' })

export interface FileHead {
  head: SegmentMetadata
  bytes: Uint8Array
}

interface FileFailure {
  error: FileError | 'changed' | 'tooLarge'
}

interface UnchangedFile {
  unchanged: true
}

export function contentMetadata<T>(response: Response): T | undefined {
  if (response.headers.get('Content-Type') !== 'application/octet-stream') return
  const header = response.headers.get('X-Porthole-Metadata')
  if (header) return JSON.parse(header)
}

export function decodeFile({ bytes, fileId, fileState, size, modified, fullRead }: FileBytes, choice?: TextEncoding): FileContent | BinaryFile {
  const file = { bytes, fileId, fileState, size, modified, fullRead }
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
  | { encoding?: TextEncoding; knownFileState?: string | null; full?: false }
  | { full: true; progress: ReadProgress }

async function getFile<T>(
  { root, path }: Required<DirectoryRequest>, signal: AbortSignal, request: FileRead | 'state',
  parse: (response: Response) => Promise<T | undefined>,
): Promise<T | FileFailure['error'] | 'unauthenticated' | 'unavailable' | 'connection'> {
  try {
    const endpoint = request === 'state' ? '/api/file/state' : '/api/file'
    let url = `${endpoint}?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`
    if (request !== 'state') {
      if (request.full) url += '&full=1'
      else {
        if (request.encoding) url += '&encoding=' + request.encoding
        if (request.knownFileState) url += '&knownFileState=' + encodeURIComponent(request.knownFileState)
      }
    }
    const response = await fetch(url, { redirect: 'manual', cache: 'no-store', signal })
    if (response.status === 401) return 'unauthenticated'
    if (!response.ok) {
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
      const failure: FileFailure = await response.json()
      const reason = failure?.error
      return reason === 'changed' || reason === 'tooLarge' || fileErrors.includes(reason) ? reason : 'unavailable'
    }
    return await parse(response) ?? 'unavailable'
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof URIError) return 'invalidPath'
    return cause instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}

export function readFileState(location: Required<DirectoryRequest>, signal: AbortSignal) {
  return getFile(location, signal, 'state', async response => {
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) return
    const current: FileObservation = await response.json()
    if (validMetadata(current) && current.fileState !== null) return { current }
  })
}

export function readFile(location: Required<DirectoryRequest>, signal: AbortSignal, request: FileRead) {
  return getFile<FileBytes | FileHead | 'unchanged'>(location, signal, request, async response => {
    if (!request.full && request.knownFileState && response.headers.get('Content-Type')?.startsWith('application/json')) {
      const result: UnchangedFile = await response.json()
      if (result?.unchanged === true) return 'unchanged'
      return
    }
    const file = contentMetadata<FileMetadata | SegmentMetadata>(response)
    if (!file || !validMetadata(file)) return
    if ('start' in file) {
      if (request.full) return
      return { head: file, bytes: new Uint8Array(await response.arrayBuffer()) }
    }
    const bytes = request.full ? await fullBytes(response, file.size, request.progress)
      : new Uint8Array(await response.arrayBuffer())
    if (!bytes || bytes.length !== file.size) return
    return { ...file, bytes, fullRead: request.full }
  })
}
