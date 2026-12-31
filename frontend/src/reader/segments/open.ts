import { shallowReactive } from 'vue'

import type { TextEncoding } from '../../api/file'
import {
  locate, readSegment, type FileSegment, type OpeningSample, type SegmentError, type TextPosition,
} from '../../api/segment'
import type { Location } from '../../files/directory'
import type { ViewPosition } from '../editor'
import { matchPosition, type ReadingTarget } from '../reader'
import {
  canJoin, destinationOffset, firstPart, lastPart, openWindow, originalPosition, type SegmentedFile, type TextWindow,
} from './window'

export function shebang(text: string) {
  return text.startsWith('#!') ? text.split('\n', 1)[0]! : ''
}

// A saved viewport describes the visible text independently of the cursor.
export function viewportTarget(position: ViewPosition): { offset: number } | TextPosition {
  return 'offset' in position ? { offset: position.offset } : { line: position.top, column: 1 }
}

type Target = { offset: number } | (TextPosition & { length?: number })

function destination(position: ReadingTarget['position'], encoding: TextEncoding): Target {
  if (!position) return { offset: 0 }
  if ('left' in position) return viewportTarget(position)
  const point = 'column' in position ? position : matchPosition(position, encoding)
  if (Number.isSafeInteger(point.line) && point.line > 0 &&
      Number.isSafeInteger(point.column) && point.column > 0) return point
  // Let the reader report invalid link coordinates against the opened file.
  return { offset: 0 }
}

// A bookmark can fall beyond EOF after a truncate. The current last
// segment is still a useful destination for a byte-based position.
export async function readAt(
  location: Location, encoding: TextEncoding, offset: number, signal: AbortSignal, allowLongScan: boolean,
) {
  const request = { ...location, encoding, allowLongScan }
  const part = await readSegment({ ...request, mode: 'at', offset }, signal)
  return part === 'outOfRange' ? readSegment({ ...request, mode: 'end' }, signal) : part
}

export async function openSegments(
  location: Location, sample: OpeningSample, manual: boolean, position: () => ReadingTarget['position'],
  signal: AbortSignal, allowLongScan: boolean,
): Promise<SegmentedFile | SegmentError> {
  const { first, encoding, etag } = sample
  let target = destination(position(), encoding)
  const request = { ...location, encoding }
  let window = first && (!('offset' in target) || target.offset < first.end) ? openWindow(first, manual, { etag }) : undefined
  while (!window || destinationOffset(window, target) === undefined) {
    if ('offset' in target) {
      const part = await readAt(location, encoding, target.offset, signal, allowLongScan)
      if (typeof part === 'string') return part
      window = openWindow(part, manual, { etag })
    } else {
      const result = await locate({ ...request, mode: 'line', line: target.line, column: target.column }, signal)
      if (typeof result === 'string') return result
      window = openWindow(result.segment!, manual, { start: result.start, etag })
    }
    // Only a live viewport can move during the read. If the user has
    // left this window, fetch the new location before replacing the text.
    signal.throwIfAborted()
    const latest = position()
    if (!latest || !('left' in latest)) break
    if ('offset' in latest && 'offset' in target && latest.offset === target.offset) break
    if ('top' in latest && 'line' in target && latest.top === target.line) break
    target = viewportTarget(latest)
  }
  if ('line' in target && target.length) {
    const rest = await completeMatch(location, window, target.column + target.length, target.line, signal)
    if (typeof rest === 'string') return rest
    window = rest
  }
  const part = firstPart(window)
  const head = part.start === 0 ? part : first
  return shallowReactive({ window, shebang: head ? shebang(head.text) : '' })
}

// A directory match can straddle the cut. Stop at the original line end
// even when the file has changed since the search.
async function completeMatch(
  location: Location, window: TextWindow, column: number, line: number, signal: AbortSignal,
) {
  const end = window.source.positionAt(window.source.doc.length)
  const point = originalPosition(window, end.line, end.column)
  if (point?.line !== line || !point.column) return window
  let remaining = column - point.column
  let part: FileSegment = lastPart(window)
  const rest: FileSegment[] = []
  while (remaining > 0 && part.end < part.size) {
    const next = await readSegment({ ...location, mode: 'after', encoding: part.encoding, offset: part.end }, signal)
    if (typeof next === 'string') return next
    if (!canJoin(part, next)) break
    rest.push(next)
    if (next.text.includes('\n')) break
    remaining -= Array.from(next.text).length
    part = next
  }
  if (!rest.length) return window
  return openWindow(firstPart(window), !!window.source.manualEncoding, { start: window.start, following: rest, etag: window.info.etag })
}
