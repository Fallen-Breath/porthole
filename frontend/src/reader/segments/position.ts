import { EditorView } from '@codemirror/view'

import {
  columnOffset, readingPosition, restoreHorizontal, type SegmentPosition, type ViewPosition,
} from '../editor'
import { matchPosition, type SourcePosition } from '../reader'
import { viewportTarget } from './open'
import { atFileEnd, measureViewport, restoreWrappedLine, reveal, segmentCenter } from './viewport'
import { destinationOffset, localPosition, byteOffsetAt, originalPosition, type TextWindow } from './window'

export function segmentPosition(
  view: EditorView, window: TextWindow, center = segmentCenter(measureViewport(view)),
): SegmentPosition {
  function pointAt(index: number) {
    const { line, column } = window.source.positionAt(index)
    const point = originalPosition(window, line, column)
    if (point?.column) return { line: point.line, column: point.column }
  }
  const offset = byteOffsetAt(window, center)
  return { offset, center: pointAt(center), cursor: pointAt(view.state.selection.main.head), left: view.scrollDOM.scrollLeft }
}

export function snapshotWindow(view: EditorView, window: TextWindow) {
  const center = segmentCenter(measureViewport(view))
  const position = segmentPosition(view, window, center)
  return { ...readingPosition(view, window.source, position), center, atEnd: atFileEnd(view, window) }
}

// Only a viewport bookmark can outlive the text. Keep it separate from
// exact line/column links and from CodeMirror's local line numbers.
export function restoreViewport(view: EditorView, window: TextWindow, saved: ViewPosition, at?: number) {
  const { doc } = window.source
  // Restore an absolute EOF only if it is still the end of this file.
  if ('offset' in saved && saved.offset >= window.info.size && destinationOffset(window, 'end') !== undefined) {
    return reveal(view, doc.length, 'end')
  }
  const anchor = at ?? destinationOffset(window, viewportTarget(saved)) ?? doc.length
  const cursor = 'offset' in saved ? saved.cursor : saved
  const head = cursor && localPosition(window, cursor)
  if (head !== view.state.selection.main.head) view.dispatch({ selection: { anchor: head ?? anchor } })
  scrollToAnchor(view, anchor, saved.left, 'top' in saved ? 'top' : undefined)
}

// The first row may start at a different column after reading a new
// window. Its horizontal scroll offset belongs to the old cut.
export function scrollToAnchor(view: EditorView, anchor: number, left: number, y?: number | 'top') {
  if (view.lineWrapping && typeof y === 'number') return restoreWrappedLine(view, anchor, y)
  const shifted = y !== 'top' && left > 0 && !view.lineWrapping && view.state.doc.lineAt(anchor).number === 1
  view.dispatch({ effects: EditorView.scrollIntoView(anchor, {
    y: y === undefined ? 'center' : 'start', yMargin: typeof y === 'number' ? y : 0,
    x: shifted ? 'center' : 'nearest',
  }) })
  if (!shifted) restoreHorizontal(view, anchor, left)
}

export function selectPosition(view: EditorView, window: TextWindow, position: SourcePosition) {
  const strict = 'column' in position
  const point = strict ? { ...position, length: 0 } : matchPosition(position, window.source.encoding)
  const { start, source } = window
  if (!start) return false
  const line = point.line - start.line + 1
  const column = line === 1 ? point.column - (start.column ?? 1) + 1 : point.column
  const offset = columnOffset(source.doc, line, column, !strict)
  if (offset === undefined && strict) return false
  const head = offset ?? source.doc.length
  const end = point.length ? columnOffset(source.doc, line, column + point.length, true) : undefined
  view.dispatch({
    selection: { head, anchor: end ?? head },
    effects: EditorView.scrollIntoView(head, { y: 'center' }),
  })
  return true
}
