import type { FileContent } from '../../api/file'
import type { FileSegment, TextPosition } from '../../api/segment'
import { columnOffset, sourceDocument } from '../editor'

export type Direction = 'before' | 'after'
export type Destination = 'end' | { offset: number } | TextPosition

// A segment always ends on a complete character and never splits a CRLF.
// Only offsets in the normalized document count a CRLF as one unit.
function piece(part: FileSegment) {
  const length = part.text.replaceAll('\r\n', '\n').length
  const breaks = part.text.match(/\n/g)?.length ?? 0
  return { ...part, length, breaks }
}

type Piece = ReturnType<typeof piece>
type Origin = { line: number; column?: number }
type Range = { from: number; to: number }

export interface SegmentedFile {
  version: Pick<FileContent, 'size' | 'modified' | 'encoding' | 'manual' | 'bom'> & { etag: string }
  window: TextWindow
  conflict: boolean
  shebang: string
}

export interface TextWindow {
  parts: Piece[]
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
  const first = firstPart(window).ref.start
  const { ref: { end }, size } = lastPart(window)
  return { first, end, size, partial: first > 0 || end < size }
}

export function isPartialLine(window: TextWindow, line: Range) {
  const last = lastPart(window)
  return (!line.from && firstPart(window).startsMidLine) ||
    (line.to === window.source.doc.length && last.ref.end < last.size)
}

export function includesLastLine(window: TextWindow) {
  const { start, total, source, noBreakAfter } = window
  if (start && start.line + source.doc.lines - 1 === total) return true
  return noBreakAfter !== undefined && lastPart(window).ref.end >= noBreakAfter
}

// A whole piece on the same row is enough to stop vertical prefetch.
// A preceding piece can include the LF that separates it from this one.
export function longLineEdges(window: TextWindow) {
  const first = firstPart(window)
  const last = lastPart(window)
  const above = first.startsMidLine && (!first.breaks ||
    first.breaks === 1 && first.length > 1 && first.text.endsWith('\n'))
  const below = last.ref.end < last.size && !last.breaks
  return { above, below }
}

function createWindow(parts: Piece[], manual: boolean, lineOffset: number, start?: Origin, total?: number): TextWindow {
  const first = parts[0]!
  const last = parts[parts.length - 1]!
  const source = sourceDocument(parts.map(p => p.text).join(''), first.encoding, manual)
  if (!first.ref.start) start = { line: 1, column: 1 }
  if (last.ref.end === last.size) {
    if (start) total = start.line + source.doc.lines - 1
    else if (total) start = { line: total - source.doc.lines + 1, column: first.startsMidLine ? undefined : 1 }
  }
  return { parts, source, lineOffset, start, total }
}

export function openWindow(part: FileSegment, manual: boolean, context: {
  start?: Origin; total?: number; previous?: FileSegment; following?: FileSegment[]
} = {}) {
  const { previous, following = [] } = context
  let { start } = context
  const parts = [piece(part), ...following.map(piece)]
  if (previous) {
    const prefix = piece(previous)
    parts.unshift(prefix)
    if (start) start = beforeStart(prefix, start)
  }
  return createWindow(parts, manual, 0, start, context.total)
}

function beforeStart(part: Piece, start: Origin): Origin {
  // Counting backwards recovers line numbers. The first partial line
  // needs its own prefix for columns, unless we never crossed an LF.
  let column
  if (!part.startsMidLine) column = 1
  else if (!part.breaks && start.column) column = start.column - Array.from(part.text).length
  return { line: start.line - part.breaks, column }
}

export function resolveStart(window: TextWindow, original: TextWindow, position: TextPosition): TextWindow {
  const first = firstPart(window)
  const line = position.line + window.lineOffset - original.lineOffset
  const column = first.ref.start === firstPart(original).ref.start ? position.column
    : first.startsMidLine ? window.start?.column : 1
  const start = { line, column }
  const total = lastPart(original).ref.end === first.size ? position.line + original.source.doc.lines - 1
    : lastPart(window).ref.end === first.size ? line + window.source.doc.lines - 1 : window.total
  return { ...window, start, total }
}

export function originalPosition(window: TextWindow, line: number, column: number): Origin | undefined {
  const { start } = window
  if (!start) return
  if (line === 1) return { line: start.line, column: start.column && start.column + column - 1 }
  return { line: start.line + line - 1, column }
}

export function destinationOffset(window: TextWindow, target: Destination) {
  const last = lastPart(window)
  if (target === 'end') return last.ref.end === last.size ? window.source.doc.length : undefined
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
export function locationAt(window: TextWindow, position: number) {
  for (const part of window.parts) {
    if (position < part.length) {
      const { start, end } = part.ref
      return { part, offset: start + Math.round(position / part.length * (end - start)) }
    }
    position -= part.length
  }
  const part = lastPart(window)
  return { part, offset: part.ref.end }
}

export function approximatePosition(window: TextWindow, offset: number) {
  let index = 0
  for (const part of window.parts) {
    const { start, end } = part.ref
    if (offset < start) return
    if (offset < end) {
      index += Math.round((offset - start) / (end - start) * part.length)
      const code = window.source.doc.sliceString(index, index + 1).charCodeAt(0)
      return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index
    }
    index += part.length
  }
  if (offset === lastPart(window).size && lastPart(window).ref.end === offset) return index
}

// A short fragment at either end of the file can lack a newline too.
function inLongLine(part: Piece) {
  return !part.breaks && part.ref.start > 0 && part.ref.end < part.size
}

// A position on a piece boundary belongs to both pieces. Count the
// same span when deciding what to fetch and what can be released.
function visibleParts({ parts }: TextWindow, { from, to }: Range) {
  let first = 0, start = 0
  while (start + parts[first]!.length < from) {
    start += parts[first]!.length
    first++
  }
  // Both neighbours must exist and join the same line to compete
  // for a single slot. Even a trailing LF separates them.
  const head = parts[first]!
  let last = first, end = start + head.length
  let sharedLine = head.startsMidLine && inLongLine(head)
  while (end <= to && last + 1 < parts.length) {
    const part = parts[++last]!
    end += part.length
    if (!inLongLine(part)) sharedLine = false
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
  window: TextWindow, direction: Direction, part: FileSegment, visible: Range, selection?: Range,
) {
  const parts = window.parts.slice()
  const incoming = piece(part)
  const before = direction === 'before'
  let start = window.start
  let cut = 0
  const { first, last, sharedLine } = visibleParts(window, visible)
  let buffer = 5
  if (inLongLine(incoming) || parts.some(inLongLine)) {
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
  const next = createWindow(parts, !!window.source.manualEncoding, lineOffset, start, window.total)
  next.noBreakAfter = window.noBreakAfter
  return { next, cut, added: incoming.length }
}
