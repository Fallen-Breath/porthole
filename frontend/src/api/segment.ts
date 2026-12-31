import { fileErrors, type DirectoryRequest } from './directory.ts'
import { decodeText, guessEncoding, isTextEncoding, type DecodedText, type TextEncoding } from './encoding.ts'
import { contentMetadata, validMetadata, type FileHead, type FileObservation, type UnsupportedFile } from './file.ts'

export type { TextEncoding } from './encoding.ts'

export type SegmentRequest = Required<DirectoryRequest> & {
  encoding: TextEncoding
  // Only for an explicit retry of this request after scanLimitExceeded.
  allowLongScan?: boolean
} & (
  | { mode: 'at' | 'before' | 'after'; offset: number }
  | { mode: 'end' }
)

export interface SegmentMetadata extends FileObservation {
  // Half-open range in the original file, including any BOM or CRLF.
  start: number
  end: number
  signature?: TextEncoding
  startsMidLine: boolean
}

export interface FileSegment extends SegmentMetadata, DecodedText {
  encoding: TextEncoding
}

// One-based line and Unicode code point column in the decoded original.
export type TextPosition = {
  line: number
  column: number
}

export type LocateRequest = Required<DirectoryRequest> & { encoding: TextEncoding } & (
  | ({ mode: 'line' } & TextPosition)
  | { mode: 'count' }
  | { mode: 'start' | 'lineStart' | 'nextLine'; offset: number }
)

export interface LocateResult<T = FileSegment> {
  file?: FileObservation // Position-only response
  start?: TextPosition // Start of the requested or returned segment.
  segment?: T
  previous?: T // Context immediately before the nextLine target.
  lines?: number
  lastLine?: boolean // No LF after the requested edge.
  atEnd?: boolean // The target is the empty line after a final LF.
}

const readErrors = [
  ...fileErrors, 'invalidRequest', 'outOfRange', 'requestTooLarge', 'scanLimitExceeded', 'busy',
] as const

interface ReadFailure {
  error: (typeof readErrors)[number]
}

export type SegmentError = ReadFailure['error'] | 'unauthenticated' | 'unavailable' | 'connection'

function matchesRequest(part: SegmentMetadata, request?: SegmentRequest | LocateRequest) {
  const { start, end, size } = part
  if (!validMetadata(part) || part.fileState === null ||
    typeof part.startsMidLine !== 'boolean' || (part.signature !== undefined && !isTextEncoding(part.signature)) ||
    !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
    start < 0 || end > size || (size ? start >= end : start !== end)) return false

  if (!request) return start === 0
  switch (request.mode) {
    case 'line':
    case 'lineStart':
    case 'nextLine':
      return true
    case 'at':
      return start <= request.offset &&
        (request.offset < end || (request.offset === size && end === size))
    case 'end':
      return end === size
    case 'before':
      return end === request.offset
    case 'after':
      return start === request.offset
    default:
      return false
  }
}

function decodeSegment(part: SegmentMetadata, bytes: Uint8Array, encoding: TextEncoding): FileSegment {
  return { ...part, encoding, ...decodeText(bytes, encoding, part.start, part.signature) }
}

export function readSegment(request: SegmentRequest, signal: AbortSignal) {
  return read('segment', request, signal, async response => {
    const part = contentMetadata<SegmentMetadata>(response)
    if (!part || !matchesRequest(part, request)) return
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length === part.end - part.start) return decodeSegment(part, bytes, request.encoding)
  })
}

export interface OpeningSample {
  openedState: string
  encoding: TextEncoding
  first?: FileSegment
}

export function openingSample(
  { head: part, bytes }: FileHead, boundary: TextEncoding, choice?: TextEncoding,
): OpeningSample | UnsupportedFile | 'unavailable' {
  if (!matchesRequest(part) || bytes.length !== part.end) return 'unavailable'
  const encoding = choice ?? guessEncoding(bytes, false)
  if (!encoding) return { error: 'binary', fileId: part.fileId, fileState: part.fileState, size: part.size, modified: part.modified }
  // The server aligned the cut before we knew the actual encoding.
  return { encoding, openedState: part.fileState, first: encoding === boundary ? decodeSegment(part, bytes, encoding) : undefined }
}

function validStart(start?: TextPosition): start is TextPosition {
  return !!start && Number.isSafeInteger(start.line) && start.line > 0 &&
    Number.isSafeInteger(start.column) && start.column > 0
}

export function locate(request: LocateRequest, signal: AbortSignal) {
  return read<LocateResult>('locate', request, signal, async response => {
    if (response.headers.get('Content-Type')?.startsWith('application/json')) {
      const result: LocateResult = await response.json()
      if (!result?.file || !validMetadata(result.file) || result.file.fileState === null) return
      if (request.mode === 'count' && Number.isSafeInteger(result.lines) && result.lines! > 0) return result
      if (request.mode === 'start' && validStart(result.start)) return result
      if (request.mode === 'nextLine' && result.lastLine) return result
      return
    }
    const metadata = contentMetadata<LocateResult<SegmentMetadata>>(response)
    if (!metadata?.segment || !matchesRequest(metadata.segment, request)) return
    const { start, previous, segment, atEnd } = metadata
    if (previous && (request.mode !== 'nextLine' ||
      !matchesRequest(previous, { ...request, mode: 'before', offset: segment.start }))) return

    // A next-line jump may include the preceding range in the same body.
    const split = previous ? previous.end - previous.start : 0
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== split + segment.end - segment.start) return
    const part = decodeSegment(segment, bytes.subarray(split), request.encoding)
    if (request.mode === 'line') {
      if (validStart(start) && (start.line < request.line ||
        (start.line === request.line && start.column <= request.column))) return { segment: part, start }
    } else if (request.mode === 'lineStart') {
      if (!part.startsMidLine && part.start <= request.offset) return { segment: part }
    } else if (request.mode === 'nextLine') {
      if (atEnd ? part.end !== part.size || !part.text.endsWith('\n')
        : part.startsMidLine || part.start <= request.offset) return
      return { segment: part, previous: previous && decodeSegment(previous, bytes.subarray(0, split), request.encoding), atEnd }
    }
  })
}

interface PreviousTail {
  fileId: string
  start: number
  end: number
  tailDigest: string
}

export interface TailRequest extends Required<DirectoryRequest> {
  encoding: TextEncoding
  allowLongScan?: boolean
  knownFileState?: string
  previous?: PreviousTail
}

type TailSegment = Pick<SegmentMetadata, 'start' | 'signature' | 'startsMidLine'>

interface TailAppend {
  from: number
  split?: number
}

interface TailResult extends FileObservation {
  tailDigest: string
  segment?: TailSegment
  append?: TailAppend
  unchanged?: boolean
}

export function readTail(request: TailRequest, signal: AbortSignal) {
  return read('tail', request, signal, async response => {
    const json = response.headers.get('Content-Type')?.startsWith('application/json')
    const info: TailResult | undefined = json ? await response.json() : contentMetadata<TailResult>(response)
    if (!info || !validMetadata(info) || !info.fileState || typeof info.tailDigest !== 'string' || !info.tailDigest) return
    const { previous } = request
    const { fileId, fileState, modified, size, tailDigest, segment, append } = info
    if (json) {
      if (info.unchanged === true && fileState === request.knownFileState) return { unchanged: true as const, tailDigest }
      return
    }
    if (info.unchanged || (segment && append)) return
    const file = { fileId, fileState, modified, size }
    if (segment && (!segment.start || !matchesRequest({ ...file, ...segment, end: size }, { ...request, mode: 'end' }))) return
    if (append) {
      const { from, split } = append
      if (!previous || previous.fileId !== fileId || from !== previous.end || from >= size) return
      if (split !== undefined && (!previous.start || !Number.isSafeInteger(split) || split <= previous.start || split >= size)) return
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== size - (append?.from ?? segment?.start ?? 0)) return
    return { file, tailDigest, bytes, segment, append }
  })
}

async function read<T>(
  operation: 'segment' | 'locate' | 'tail', request: SegmentRequest | LocateRequest | TailRequest, signal: AbortSignal,
  parse: (response: Response) => Promise<T | undefined>,
): Promise<T | SegmentError> {
  try {
    const response = await fetch('/api/file/' + operation, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Porthole-Request': '1' },
      body: JSON.stringify(request),
      cache: 'no-store',
      redirect: 'manual',
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    if (!response.ok) {
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
      const failure: ReadFailure = await response.json()
      return readErrors.includes(failure?.error) ? failure.error : 'unavailable'
    }
    return await parse(response) ?? 'unavailable'
  } catch (error) {
    signal.throwIfAborted()
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
