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

const segmentErrors = [...fileErrors, 'changed', 'invalidRequest', 'outOfRange', 'requestTooLarge', 'scanLimitExceeded'] as const
interface SegmentFailure {
  error: (typeof segmentErrors)[number]
}

export type SegmentError = SegmentFailure['error'] | 'unauthenticated' | 'unavailable' | 'connection'

function matchesRequest(part: FileSegment, request: SegmentRequest) {
  const { ref, size } = part
  if (!Number.isSafeInteger(size) || size < 0 || !Number.isInteger(part.modified) ||
    typeof part.text !== 'string' || typeof part.bom !== 'boolean' ||
    typeof part.startsMidLine !== 'boolean' || typeof part.hadReplacement !== 'boolean' ||
    !ref || !Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end) ||
    ref.start < 0 || ref.end > size || (size ? ref.start >= ref.end : ref.start !== ref.end) ||
    typeof ref.tag !== 'string' || !ref.tag || typeof ref.digest !== 'string' || !ref.digest) return false

  if (request.base && request.base.tag !== ref.tag) return false
  switch (request.mode) {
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

export async function readSegment(request: SegmentRequest, signal: AbortSignal): Promise<FileSegment | SegmentError> {
  try {
    const response = await fetch('/api/file/segment', {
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
      const failure: SegmentFailure = await response.json()
      return segmentErrors.includes(failure?.error) ? failure.error : 'unavailable'
    }
    const part: FileSegment = await response.json()
    return part && matchesRequest(part, request) ? part : 'unavailable'
  } catch (error) {
    signal.throwIfAborted()
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
