import { fileErrors, type DirectoryRequest } from './directory.ts'
import { isTextEncoding, type FileMetadata, type TextEncoding } from './file'

export type { TextEncoding } from './file'

export interface SegmentRef {
  // Half-open range in the original file, including any BOM or CRLF.
  start: number
  end: number
  encoding: TextEncoding
  tag: string
  digest: string
}

export type SegmentRequest = Required<DirectoryRequest> & {
  // Only for an explicit retry of this request after scanLimitExceeded.
  allowLongScan?: boolean
} & (
  | { mode: 'at'; offset: number; encoding?: TextEncoding; base?: SegmentRef }
  | { mode: 'end'; encoding?: TextEncoding; base?: SegmentRef }
  | { mode: 'before' | 'after'; base: SegmentRef }
)

export interface FileSegment extends FileMetadata {
  ref: SegmentRef
  text: string
  bom: boolean
  startsMidLine: boolean
  hadReplacement: boolean
  suspect?: boolean
}

// One-based line and Unicode code point column in the decoded original.
export interface TextPosition {
  line: number
  column: number
}

export type LocateRequest = Required<DirectoryRequest> & (
  | ({ mode: 'line'; encoding?: TextEncoding; base?: SegmentRef } & TextPosition)
  | { mode: 'start' | 'count' | 'lineStart' | 'nextLine'; base: SegmentRef }
)

export interface LocateResult {
  start?: TextPosition // Start of the requested or returned segment.
  segment?: FileSegment
  previous?: FileSegment // Context immediately before the nextLine target.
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

function matchesRequest(part: FileSegment, request: SegmentRequest | LocateRequest) {
  const { ref, size } = part
  if (!Number.isSafeInteger(size) || size < 0 || !Number.isInteger(part.modified) ||
    typeof part.text !== 'string' || typeof part.bom !== 'boolean' ||
    typeof part.startsMidLine !== 'boolean' || typeof part.hadReplacement !== 'boolean' ||
    !ref || !Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end) ||
    ref.start < 0 || ref.end > size || (size ? ref.start >= ref.end : ref.start !== ref.end) ||
    typeof ref.tag !== 'string' || !ref.tag || typeof ref.digest !== 'string' || !ref.digest ||
    !isTextEncoding(ref.encoding)) return false

  if (request.base && request.base.tag !== ref.tag) return false
  const encoding = ('encoding' in request && request.encoding) || request.base?.encoding
  if (encoding && ref.encoding !== encoding) return false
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

export function readSegment(request: SegmentRequest, signal: AbortSignal) {
  return read<FileSegment>('segment', request, signal, part => matchesRequest(part, request))
}

export function locate(request: LocateRequest, signal: AbortSignal) {
  return read<LocateResult>('locate', request, signal, ({ start, segment, previous, lines, lastLine, atEnd }) => {
    if (request.mode === 'count') return Number.isSafeInteger(lines) && lines! > 0
    if (request.mode === 'lineStart' || request.mode === 'nextLine') {
      if (lastLine) return request.mode === 'nextLine' && !segment && !previous
      if (!segment || !matchesRequest(segment, request)) return false
      if (request.mode === 'lineStart') return !previous && !segment.startsMidLine && segment.ref.start <= request.base.start
      if (previous && !matchesRequest(previous, { ...request, mode: 'before', base: segment.ref })) return false
      return atEnd ? segment.ref.end === segment.size && segment.text.endsWith('\n')
        : !segment.startsMidLine && segment.ref.start > request.base.end
    }
    if (!start || !Number.isSafeInteger(start.line) || start.line < 1 ||
      !Number.isSafeInteger(start.column) || start.column < 1) return false
    if (request.mode === 'line') {
      return !!segment && matchesRequest(segment, request) && start.line <= request.line &&
        (start.line < request.line || start.column <= request.column)
    }
    return true
  })
}

async function read<T>(
  operation: 'segment' | 'locate', request: SegmentRequest | LocateRequest, signal: AbortSignal,
  matches: (result: T) => boolean,
): Promise<T | BinaryFile | SegmentError> {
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
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
    if (!response.ok) {
      const failure: ReadFailure | BinaryFile = await response.json()
      if (failure?.error === 'binary') {
        return Number.isSafeInteger(failure.size) && Number.isInteger(failure.modified) ? failure : 'unavailable'
      }
      return readErrors.includes(failure?.error) ? failure.error : 'unavailable'
    }
    const result: T = await response.json()
    return result && matches(result) ? result : 'unavailable'
  } catch (error) {
    signal.throwIfAborted()
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
