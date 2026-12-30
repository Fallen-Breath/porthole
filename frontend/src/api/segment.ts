import { fileErrors, type DirectoryRequest } from './directory.ts'
import { decodeText, guessEncoding, isTextEncoding, type DecodedText, type TextEncoding } from './encoding.ts'
import { contentMetadata, type FileMetadata } from './file.ts'

export type { TextEncoding } from './encoding.ts'

export interface SegmentRef {
  // Half-open range in the original file, including any BOM or CRLF.
  start: number
  end: number
  tag: string
  digest: string
}

export type SegmentRequest = Required<DirectoryRequest> & {
  encoding: TextEncoding
  // Only for an explicit retry of this request after scanLimitExceeded.
  allowLongScan?: boolean
} & (
  | { mode: 'at'; offset: number; base?: SegmentRef }
  | { mode: 'end'; base?: SegmentRef }
  | { mode: 'before' | 'after'; base: SegmentRef }
)

interface SegmentMetadata extends FileMetadata {
  ref: SegmentRef
  signature?: TextEncoding
  startsMidLine: boolean
}

export interface FileSegment extends SegmentMetadata, DecodedText {
  encoding: TextEncoding
}

// One-based line and Unicode code point column in the decoded original.
export interface TextPosition {
  line: number
  column: number
}

export type LocateRequest = Required<DirectoryRequest> & { encoding: TextEncoding } & (
  | ({ mode: 'line'; base?: SegmentRef } & TextPosition)
  | { mode: 'start' | 'count' | 'lineStart' | 'nextLine'; base: SegmentRef }
)

export interface LocateResult<T = FileSegment> {
  start?: TextPosition // Start of the requested or returned segment.
  segment?: T
  previous?: T // Context immediately before the nextLine target.
  lines?: number
  lastLine?: boolean // No LF after the requested edge.
  atEnd?: boolean // The target is the empty line after a final LF.
}

const readErrors = [
  ...fileErrors, 'changed', 'invalidRequest', 'outOfRange', 'requestTooLarge', 'scanLimitExceeded', 'busy',
] as const

interface ReadFailure {
  error: (typeof readErrors)[number]
}

export type SegmentError = ReadFailure['error'] | 'unauthenticated' | 'unavailable' | 'connection'
export interface BinaryFile extends FileMetadata {
  error: 'binary'
}

function matchesRequest(part: SegmentMetadata, request: SegmentRequest | LocateRequest) {
  const { ref, size } = part
  if (!Number.isSafeInteger(size) || size < 0 || !Number.isInteger(part.modified) ||
    typeof part.startsMidLine !== 'boolean' || (part.signature !== undefined && !isTextEncoding(part.signature)) ||
    !ref || !Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end) ||
    ref.start < 0 || ref.end > size || (size ? ref.start >= ref.end : ref.start !== ref.end) ||
    typeof ref.tag !== 'string' || !ref.tag || typeof ref.digest !== 'string' || !ref.digest) return false

  if (request.base && request.base.tag !== ref.tag) return false
  switch (request.mode) {
    case 'line':
    case 'lineStart':
    case 'nextLine':
      return true
    case 'at':
      return ref.start <= request.offset &&
        (request.offset < ref.end || (request.offset === size && ref.end === size))
    case 'end':
      return ref.end === size
    case 'before':
      return ref.end === request.base.start
    case 'after':
      return ref.start === request.base.end
    default:
      return false
  }
}

function decodeSegment(part: SegmentMetadata, bytes: Uint8Array, encoding: TextEncoding): FileSegment {
  return { ...part, encoding, ...decodeText(bytes, encoding, part.ref.start, part.signature) }
}

function segmentBytes(request: SegmentRequest, signal: AbortSignal) {
  return read('segment', request, signal, async response => {
    const part = contentMetadata<SegmentMetadata>(response)
    if (!part || !matchesRequest(part, request)) return
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length === part.ref.end - part.ref.start) return { part, bytes }
  })
}

export async function readSegment(request: SegmentRequest, signal: AbortSignal) {
  const result = await segmentBytes(request, signal)
  return typeof result === 'string' ? result : decodeSegment(result.part, result.bytes, request.encoding)
}

interface OpeningSample {
  encoding: TextEncoding
  first?: FileSegment
}

// Request a UTF-8 boundary so the common case can display the sample
// directly. A different encoding may require a different cut.
export async function readHead(
  { root, path }: Required<DirectoryRequest>, signal: AbortSignal,
): Promise<OpeningSample | BinaryFile | SegmentError> {
  const result = await segmentBytes({ root, path, mode: 'at', offset: 0, encoding: 'utf-8' }, signal)
  if (typeof result === 'string') return result
  const { part, bytes } = result
  const complete = part.ref.end === part.size
  const encoding = guessEncoding(bytes, complete)
  if (!encoding) return { error: 'binary', size: part.size, modified: part.modified }
  if (!complete && encoding !== 'utf-8') return { encoding }
  return { encoding, first: decodeSegment(part, bytes, encoding) }
}

function validStart(start?: TextPosition): start is TextPosition {
  return !!start && Number.isSafeInteger(start.line) && start.line > 0 &&
    Number.isSafeInteger(start.column) && start.column > 0
}

export function locate(request: LocateRequest, signal: AbortSignal) {
  return read<LocateResult>('locate', request, signal, async response => {
    if (response.headers.get('Content-Type')?.startsWith('application/json')) {
      const result: LocateResult = await response.json()
      if (request.mode === 'count' && Number.isSafeInteger(result?.lines) && result.lines! > 0) return result
      if (request.mode === 'start' && validStart(result?.start)) return result
      if (request.mode === 'nextLine' && result?.lastLine) return result
      return
    }
    const metadata = contentMetadata<LocateResult<SegmentMetadata>>(response)
    if (!metadata?.segment || !matchesRequest(metadata.segment, request)) return
    const { start, previous, segment, atEnd } = metadata
    if (previous && (request.mode !== 'nextLine' ||
      !matchesRequest(previous, { ...request, mode: 'before', base: segment.ref }))) return

    // A next-line jump may include the preceding range in the same body.
    const split = previous ? previous.ref.end - previous.ref.start : 0
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== split + segment.ref.end - segment.ref.start) return
    const part = decodeSegment(segment, bytes.subarray(split), request.encoding)
    if (request.mode === 'line') {
      if (validStart(start) && (start.line < request.line ||
        (start.line === request.line && start.column <= request.column))) return { segment: part, start }
    } else if (request.mode === 'lineStart') {
      if (!part.startsMidLine && part.ref.start <= request.base.start) return { segment: part }
    } else if (request.mode === 'nextLine') {
      if (atEnd ? part.ref.end !== part.size || !part.text.endsWith('\n')
        : part.startsMidLine || part.ref.start <= request.base.end) return
      return { segment: part, previous: previous && decodeSegment(previous, bytes.subarray(0, split), request.encoding), atEnd }
    }
  })
}

async function read<T>(
  operation: 'segment' | 'locate', request: SegmentRequest | LocateRequest, signal: AbortSignal,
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
