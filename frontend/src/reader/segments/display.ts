import { foldedRanges, unfoldEffect } from '@codemirror/language'
import { ChangeSet, type StateEffect } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

import type { FileSegment } from '../../api/segment'
import { numberGutter, restoreHorizontal } from '../editor'
import {
  approximatePosition, extendWindow, firstPart, lastPart, localPosition, maxParts,
  type Destination, type Direction, type TextWindow,
} from './window'

export function gutter(window: TextWindow) {
  return window.start ? numberGutter(window.start.line) : []
}

export function atBottom(view: EditorView) {
  const { scrollHeight, scrollTop, clientHeight } = view.scrollDOM
  return scrollHeight - clientHeight - scrollTop <= view.documentPadding.bottom + view.defaultLineHeight / 2
}

function alignEdge(view: EditorView, end: boolean) {
  // CodeMirror aligns the glyph, which can leave some of the line box
  // outside the viewport. Finish its pending layout before aligning the edge.
  view.coordsAtPos(end ? view.state.doc.length : 0)
  view.scrollDOM.scrollTop = end ? view.scrollDOM.scrollHeight : 0
}

export function destinationOffset(window: TextWindow, target: Destination) {
  const last = lastPart(window)
  if (target === 'end') return last.ref.end === last.size ? window.source.doc.length : undefined
  if ('offset' in target) return approximatePosition(window, target.offset)
  return localPosition(window, target)
}

export function reveal(view: EditorView, offset: number, target: Destination) {
  const head = target !== 'end' && 'offset' in target && !target.offset
  view.dispatch({
    selection: { anchor: offset },
    effects: EditorView.scrollIntoView(offset, { y: head ? 'start' : target === 'end' ? 'end' : 'center' }),
  })
  if (target === 'end' || head) alignEdge(view, !head)
}

// A folded block can survive a cut as a placeholder without its
// opening line. Expand at the cut, or when extending an incomplete tail.
function openBoundaryFolds(view: EditorView, direction: Direction, cut: number) {
  const { state } = view
  const size = state.doc.length
  const tail = state.doc.lineAt(Math.max(0, size - 1)).from
  const effects: StateEffect<unknown>[] = []
  foldedRanges(state).between(0, size, (from, to) => {
    if (direction === 'before' ? to > size - cut : from < cut || to >= tail) {
      effects.push(unfoldEffect.of({ from, to }))
    }
  })
  if (effects.length) view.dispatch({ effects })
}

export function appendChanges(view: EditorView, window: TextWindow, direction: Direction, part: FileSegment) {
  const { selection, doc } = view.state
  const { from, to } = selection.main
  const visible = view.viewport
  const keep = from === to ? visible : { from: Math.min(from, visible.from), to: Math.max(to, visible.to) }
  const { next, cut, added } = extendWindow(window, direction, part, keep)
  const updated = next.source.doc
  const changes = ChangeSet.of(direction === 'before' ? [
    { from: 0, insert: updated.slice(0, added) }, { from: doc.length - cut, to: doc.length },
  ] : [
    { from: 0, to: cut }, { from: doc.length, insert: updated.slice(updated.length - added) },
  ], doc.length)
  openBoundaryFolds(view, direction, cut)
  return { next, changes }
}

// Sample when the result arrives, since the user may have moved while
// waiting. Adding a gutter can change wrapping even without any edits.
export function updateWindow(
  view: EditorView, window: TextWindow, effects: StateEffect<unknown>[], changes?: ChangeSet,
) {
  const last = lastPart(window)
  const scroller = view.scrollDOM
  const box = scroller.getBoundingClientRect()
  const anchor = view.posAtCoords({ x: box.left + 2, y: box.top + view.defaultLineHeight / 2 }, false)
  const top = view.coordsAtPos(anchor)?.top
  const left = scroller.scrollLeft
  const atEnd = last.ref.end === last.size && atBottom(view)
  const mapped = changes ? changes.mapPos(anchor, 1) : anchor
  // Let CodeMirror map nonempty selections without expanding folds.
  const cursor = view.state.selection.main
  const selection = changes && cursor.empty && !cursor.head ? { anchor: changes.mapPos(0, 1) } : undefined
  view.dispatch({ changes, effects, selection })
  if (atEnd) {
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length, { y: 'end' }) })
    alignEdge(view, true)
  }
  else if (top !== undefined) {
    view.dispatch({ effects: EditorView.scrollIntoView(mapped, { y: 'start', yMargin: Math.max(0, top - box.top) }) })
  }
  restoreHorizontal(view, mapped, left)
}

export function approachingEdge(view: EditorView, window: TextWindow): Direction | undefined {
  const { scrollTop, scrollHeight, clientHeight } = view.scrollDOM
  const distance = scrollHeight - clientHeight
  if (clientHeight <= 0) return
  const last = lastPart(window)
  // A line jump near EOF may yield only the last few lines. Fill a
  // short viewport without chasing a single unwrapped line indefinitely.
  if (distance <= 0) {
    if (window.parts.length >= maxParts) return
    if (last.ref.end < last.size) return 'after'
    if (firstPart(window).ref.start) return 'before'
    return
  }
  const remaining = distance - scrollTop
  const threshold = Math.min(distance / 3, clientHeight * 3)
  if (scrollTop <= threshold && firstPart(window).ref.start > 0) return 'before'
  if (remaining <= threshold && last.ref.end < last.size) return 'after'
}
