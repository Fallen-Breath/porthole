import type { FileSegment, TextPosition } from '../../api/segment'
import { columnOffset, sourceDocument } from '../editor'

export type Direction = 'before' | 'after'
export type Destination = 'end' | { offset: number } | TextPosition
export const maxParts = 5

// A segment always ends on a complete character and never splits a CRLF.
// Only offsets in the normalized document count a CRLF as one unit.
function piece(part: FileSegment) {
  const length = part.text.replaceAll('\r\n', '\n').length
  const breaks = part.text.match(/\n/g)?.length ?? 0
  return { ...part, length, breaks }
}

type Piece = ReturnType<typeof piece>
type Origin = { line: number; column?: number }

export interface TextWindow {
  parts: Piece[]
  source: ReturnType<typeof sourceDocument>
  // Relative to the first segment of a jump. A slow lookup may finish
  // after scrolling has evicted the segment that was queried.
  lineOffset: number
  start?: Origin
  total?: number
}

export function firstPart(window: TextWindow) {
  return window.parts[0]!
}

export function lastPart(window: TextWindow) {
  return window.parts[window.parts.length - 1]!
}

function createWindow(parts: Piece[], manual: boolean, lineOffset: number, start?: Origin, total?: number): TextWindow {
  const first = parts[0]!
  const last = parts[parts.length - 1]!
  const source = sourceDocument(parts.map(p => p.text).join(''), first.ref.encoding, manual)
  if (!first.ref.start) start = { line: 1, column: 1 }
  if (last.ref.end === last.size) {
    if (start) total = start.line + source.doc.lines - 1
    else if (total) start = { line: total - source.doc.lines + 1, column: first.startsMidLine ? undefined : 1 }
  }
  return { parts, source, lineOffset, start, total }
}

export function openWindow(part: FileSegment, manual: boolean, start?: TextPosition, total?: number) {
  return createWindow([piece(part)], manual, 0, start, total)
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

export function extendWindow(
  window: TextWindow, direction: Direction, part: FileSegment, keep: { from: number; to: number },
) {
  const parts = window.parts.slice()
  const incoming = piece(part)
  const before = direction === 'before'
  let start = window.start
  let cut = 0
  // Keep a few adjacent pieces for reversing direction. Never trim
  // through the visible text or an active selection.
  let lineOffset = window.lineOffset
  while (parts.length >= maxParts) {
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
  return { next, cut, added: incoming.length }
}
