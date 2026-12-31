import type { FileContent, FileObservation } from '../../api/file'
import type { FileSegment, LocateResult, TextPosition } from '../../api/segment'
import { columnOffset, sourceDocument } from '../editor'

export type Direction = 'before' | 'after'
export type Destination = 'end' | { offset: number } | TextPosition

// The editor counts CRLF as one unit. A write at an old boundary can
// make two individually valid pieces disagree with their combined length.
export function canJoin(left: FileSegment, right: FileSegment) {
  return left.end === right.start && !(left.text.endsWith('\r') && right.text.startsWith('\n'))
}

function piece(part: FileSegment) {
  const length = part.text.replaceAll('\r\n', '\n').length
  const breaks = part.text.match(/\n/g)?.length ?? 0
  return { ...part, length, breaks }
}

type Piece = ReturnType<typeof piece>
type Origin = { line: number; column?: number }
type Range = { from: number; to: number }

export interface SegmentedFile {
  window: TextWindow
  openedState: string | null
  shebang: string
}

export interface TailBytes {
  bytes: Uint8Array
  tailDigest: string
}

export interface SegmentAppend {
  previous: FileSegment
  completed?: FileSegment
  last: FileSegment
  tail: TailBytes
}

export interface TextWindow {
  info: FileObservation & Pick<FileContent, 'encoding' | 'manual' | 'bom'>
  parts: Piece[]
  // Only valid while the corresponding last piece is retained.
  tail?: TailBytes
  source: ReturnType<typeof sourceDocument>
  // Relative to the first segment of a jump. A slow lookup may finish
  // after scrolling has evicted the segment that was queried.
  lineOffset: number
  start?: Origin
  total?: number
  // A next-line lookup found no LF from this byte offset to EOF.
  noBreakAfter?: number
}

export function firstPart(window: TextWindow) {
  return window.parts[0]!
}

export function lastPart(window: TextWindow) {
  return window.parts[window.parts.length - 1]!
}

export function loadedRange(window: TextWindow) {
  const first = firstPart(window).start
  const { end } = lastPart(window)
  const { size } = window.info
  return { first, end, size, partial: first > 0 || end < size }
}

export function isPartialLine(window: TextWindow, line: Range) {
  const last = lastPart(window)
  return (!line.from && firstPart(window).startsMidLine) ||
    (line.to === window.source.doc.length && last.end < window.info.size)
}

export function includesLastLine(window: TextWindow) {
  const { start, total, source, noBreakAfter } = window
  if (start && start.line + source.doc.lines - 1 === total) return true
  return noBreakAfter !== undefined && lastPart(window).end >= noBreakAfter
}

// A whole piece on the same row is enough to stop vertical prefetch.
// A preceding piece can include the LF that separates it from this one.
export function longLineEdges(window: TextWindow) {
  const first = firstPart(window)
  const last = lastPart(window)
  const above = first.startsMidLine && (!first.breaks ||
    first.breaks === 1 && first.length > 1 && first.text.endsWith('\n'))
  const below = last.end < window.info.size && !last.breaks
  return { above, below }
}

// The latest observation determines whether earlier EOF and line counts still apply.
function updatedInfo({ info }: TextWindow, { fileId, fileState, size, modified }: FileObservation) {
  return fileState === info.fileState ? info : { ...info, fileId, fileState, size, modified }
}

function createWindow(
  parts: Piece[], info: TextWindow['info'], lineOffset: number, start?: Origin, total?: number,
): TextWindow {
  const first = parts[0]!
  const last = parts[parts.length - 1]!
  const source = sourceDocument(parts.map(p => p.text).join(''), info.encoding, info.manual)
  if (!first.start) start = { line: 1, column: 1 }
  if (last.end === info.size) {
    if (start) total = start.line + source.doc.lines - 1
    else if (total) start = { line: total - source.doc.lines + 1, column: first.startsMidLine ? undefined : 1 }
  }
  return { parts, info, source, lineOffset, start, total }
}

export function openWindow(part: FileSegment, manual: boolean, context: {
  start?: Origin; previous?: FileSegment; following?: FileSegment[]; from?: TextWindow
} = {}) {
  const { previous, following = [], from } = context
  const { fileId, fileState, size, modified, encoding, bom } = following.at(-1) ?? part
  const info = { fileId, fileState, size, modified, encoding, bom, manual }
  let { start } = context
  const parts = [piece(part), ...following.map(piece)]
  if (previous) {
    const prefix = piece(previous)
    parts.unshift(prefix)
    if (start) start = beforeStart(prefix, start)
  }
  return createWindow(parts, info, 0, start, fileState === from?.info.fileState ? from.total : undefined)
}

function beforeStart(part: Piece, start: Origin): Origin | undefined {
  if (part.breaks >= start.line) return
  // Counting backwards recovers line numbers. The first partial line
  // needs its own prefix for columns, unless we never crossed an LF.
  let column
  if (!part.startsMidLine) column = 1
  else if (!part.breaks && start.column) {
    const at = start.column - Array.from(part.text).length
    if (at > 0) column = at
  }
  return { line: start.line - part.breaks, column }
}

export function resolvePosition(window: TextWindow, original: TextWindow, result: LocateResult): TextWindow {
  const info = updatedInfo(window, result.file!)
  const first = firstPart(window)
  let { start, total, noBreakAfter } = window
  if (info !== window.info) {
    total = undefined
    noBreakAfter = undefined
  }
  if (result.start) {
    const line = result.start.line + window.lineOffset - original.lineOffset
    const column = first.start === firstPart(original).start ? result.start.column
      : first.startsMidLine ? start?.column : 1
    start = line > 0 ? { line, column } : undefined
    if (lastPart(original).end === info.size) total = result.start.line + original.source.doc.lines - 1
    else if (start && lastPart(window).end === info.size) total = line + window.source.doc.lines - 1
  } else if (result.lines) {
    total = result.lines
    if (!start && lastPart(window).end === info.size && total >= window.source.doc.lines) {
      start = { line: total - window.source.doc.lines + 1, column: first.startsMidLine ? undefined : 1 }
    }
  }
  return { ...window, info, start, total, noBreakAfter }
}

export function originalPosition(window: TextWindow, line: number, column: number): Origin | undefined {
  const { start } = window
  if (!start) return
  if (line === 1) return { line: start.line, column: start.column && start.column + column - 1 }
  return { line: start.line + line - 1, column }
}

export function destinationOffset(window: TextWindow, target: Destination) {
  const last = lastPart(window)
  if (target === 'end') return last.end === window.info.size ? window.source.doc.length : undefined
  if ('offset' in target) return approximatePosition(window, target.offset)
  return localPosition(window, target)
}

export function localPosition({ source, start }: TextWindow, target: TextPosition) {
  if (!start) return
  const line = target.line - start.line + 1
  const column = line === 1 ? start.column && target.column - start.column + 1 : target.column
  if (column && column > 0) return columnOffset(source.doc, line, column)
}

// The byte ratio is only used for approximate navigation and display.
// Exact jumps always use a decoded line and column.
export function byteOffsetAt(window: TextWindow, position: number) {
  for (const part of window.parts) {
    if (position < part.length) {
      const { start, end } = part
      return start + Math.round(position / part.length * (end - start))
    }
    position -= part.length
  }
  return lastPart(window).end
}

export function approximatePosition(window: TextWindow, offset: number) {
  let index = 0
  for (const part of window.parts) {
    const { start, end } = part
    if (offset < start) return
    if (offset < end) {
      index += Math.round((offset - start) / (end - start) * part.length)
      const code = window.source.doc.sliceString(index, index + 1).charCodeAt(0)
      return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index
    }
    index += part.length
  }
  if (offset === window.info.size && lastPart(window).end === offset) return index
}

// A short fragment at either end of the file can lack a newline too.
function inLongLine(part: Piece, size: number) {
  return !part.breaks && part.start > 0 && part.end < size
}

// A position on a piece boundary belongs to both pieces. Count the
// same span when deciding what to fetch and what can be released.
function visibleParts({ parts, info }: TextWindow, { from, to }: Range, size = info.size) {
  let first = 0, start = 0
  while (start + parts[first]!.length < from) {
    start += parts[first]!.length
    first++
  }
  // Both neighbours must exist and join the same line to compete
  // for a single slot. Even a trailing LF separates them.
  const head = parts[first]!
  let last = first, end = start + head.length
  let sharedLine = head.startsMidLine && inLongLine(head, size)
  while (end <= to && last + 1 < parts.length) {
    const part = parts[++last]!
    end += part.length
    if (!inLongLine(part, size)) sharedLine = false
  }
  const nearer: Direction = from - start < end - to ? 'before' : 'after'
  return { first, last, sharedLine, nearer }
}

// Only prefetch immediate neighbours. On a single long line they
// share one slot, given to the nearer end.
export function prefetchEdges(window: TextWindow, visible: Range) {
  const { first, last, sharedLine, nearer } = visibleParts(window, visible)
  return {
    before: first === 0 && (!sharedLine || nearer === 'before'),
    after: last === window.parts.length - 1 && (!sharedLine || nearer === 'after'),
  }
}

export function extendWindow(
  window: TextWindow, direction: Direction, update: FileSegment | SegmentAppend, visible: Range, selection?: Range,
) {
  const parts = window.parts.slice()
  const part = 'previous' in update ? update.last : update
  const incoming = piece(part)
  const before = direction === 'before'
  let start = window.start
  let cut = 0
  // The old EOF may now be inside a long line.
  const { first, last, sharedLine } = visibleParts(window, visible, part.size)
  if ('previous' in update) {
    // A batch can finish a previously incomplete character or CRLF.
    // Replace the old last piece, keeping only the new tail's raw bytes.
    parts.pop()
    if (update.completed) parts.push(piece(update.completed))
  }
  let buffer = 5
  if (inLongLine(incoming, part.size) || parts.some(p => inLongLine(p, part.size))) {
    // Three pieces on one line can exceed CodeMirror's spacer limit.
    // Across a line break, keep the opposite neighbour instead of
    // evicting it and immediately fetching it again.
    const opposite = before ? last < parts.length - 1 : first > 0
    buffer = !sharedLine && opposite ? 2 : 1
  }
  const limit = last - first + 1 + buffer
  const keep = selection
    ? { from: Math.min(visible.from, selection.from), to: Math.max(visible.to, selection.to) }
    : visible
  let lineOffset = window.lineOffset
  while (parts.length >= limit) {
    const distant = parts[before ? parts.length - 1 : 0]!
    const next = cut + distant.length
    if (before ? window.source.doc.length - next <= keep.to : next >= keep.from) break
    cut = next
    if (before) parts.pop()
    else lineOffset += parts.shift()!.breaks
  }
  if (before) {
    parts.unshift(incoming)
    lineOffset -= incoming.breaks
    if (start) start = beforeStart(incoming, start)
  } else {
    parts.push(incoming)
    if (cut && start) {
      const pos = window.source.positionAt(cut)
      start = originalPosition(window, pos.line, pos.column)
    }
  }
  const info = updatedInfo(window, part)
  const next = createWindow(parts, info, lineOffset, start, info === window.info ? window.total : undefined)
  if (lastPart(next) === lastPart(window)) next.tail = window.tail
  if ('previous' in update) next.tail = update.tail
  if (info === window.info) next.noBreakAfter = window.noBreakAfter
  return { next, cut, added: incoming.length }
}
