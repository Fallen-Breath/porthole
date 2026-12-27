import { fileErrors, type DirectoryRequest } from './directory.ts'
import type { FileMetadata } from './file'

export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gbk' | 'gb18030'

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
  | { mode: 'at'; offset: number; encoding: TextEncoding; base?: SegmentRef }
  | { mode: 'end'; encoding: TextEncoding; base?: SegmentRef }
  | { mode: 'before' | 'after'; base: SegmentRef }
)

export interface FileSegment extends FileMetadata {
  ref: SegmentRef
  text: string
  bom: boolean
  startsMidLine: boolean
  hadReplacement: boolean
}

// One-based line and Unicode code point column in the decoded original.
export interface TextPosition {
  line: number
  column: number
}

export type LocateRequest = Required<DirectoryRequest> & (
  | ({ mode: 'line'; encoding: TextEncoding; base?: SegmentRef } & TextPosition)
  | { mode: 'start' | 'count'; base: SegmentRef }
)

export interface LocateResult {
  start?: TextPosition // Start of the requested or returned segment.
  segment?: FileSegment
  lines?: number
}

const readErrors = [
  ...fileErrors, 'changed', 'invalidRequest', 'outOfRange', 'requestTooLarge', 'scanLimitExceeded', 'busy',
] as const

interface ReadFailure {
  error: (typeof readErrors)[number]
}

export type SegmentError = ReadFailure['error'] | 'unauthenticated' | 'unavailable' | 'connection'

function matchesRequest(part: FileSegment, request: SegmentRequest | Extract<LocateRequest, { mode: 'line' }>) {
  const { ref, size } = part
  if (!Number.isSafeInteger(size) || size < 0 || !Number.isInteger(part.modified) ||
    typeof part.text !== 'string' || typeof part.bom !== 'boolean' ||
    typeof part.startsMidLine !== 'boolean' || typeof part.hadReplacement !== 'boolean' ||
    !ref || !Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end) ||
    ref.start < 0 || ref.end > size || (size ? ref.start >= ref.end : ref.start !== ref.end) ||
    typeof ref.tag !== 'string' || !ref.tag || typeof ref.digest !== 'string' || !ref.digest) return false

  if (request.base && request.base.tag !== ref.tag) return false
  switch (request.mode) {
    case 'line':
      return ref.encoding === request.encoding
    case 'at':
      return ref.encoding === request.encoding && ref.start <= request.offset &&
        (request.offset < ref.end || (request.offset === size && ref.end === size))
    case 'end':
      return ref.encoding === request.encoding && ref.end === size
    case 'before':
      return ref.encoding === request.base.encoding && ref.end === request.base.start
    case 'after':
      return ref.encoding === request.base.encoding && ref.start === request.base.end
  }
}

export function readSegment(request: SegmentRequest, signal: AbortSignal) {
  return read<FileSegment>('segment', request, signal, part => matchesRequest(part, request))
}

export function locate(request: LocateRequest, signal: AbortSignal) {
  return read<LocateResult>('locate', request, signal, ({ start, segment, lines }) => {
    if (request.mode === 'count') return Number.isSafeInteger(lines) && lines! > 0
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
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
    if (!response.ok) {
      const failure: ReadFailure = await response.json()
      return readErrors.includes(failure?.error) ? failure.error : 'unavailable'
    }
    const result: T = await response.json()
    return result && matches(result) ? result : 'unavailable'
  } catch (error) {
    signal.throwIfAborted()
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
