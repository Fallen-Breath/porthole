import { foldedRanges, unfoldEffect } from '@codemirror/language'
import { ChangeSet, EditorSelection, type StateEffect } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type MouseSelectionStyle } from '@codemirror/view'
import { shallowRef } from 'vue'

import type { FileSegment } from '../../api/segment'
import { numberGutter } from '../editor'
import { readDirection, type AdjacentRead } from './requests'
import { captureAnchor, measureViewport, restoreAnchor } from './viewport'
import {
  approximatePosition, extendWindow, firstPart, lastPart, localPosition, longLineEdges,
  type Destination, type Direction, type TextWindow,
} from './window'

export function gutter(window: TextWindow) {
  return window.start ? numberGutter(window.start.line) : []
}

export const truncatedStart = EditorView.decorations.of(Decoration.set([
  Decoration.line({ class: 'truncated-start' }).range(0),
]))

// CodeMirror maps the mouse anchor separately from the selection. At
// position zero the anchor must follow the text when a prefix arrives.
export function dragFromStart(view: EditorView, event: MouseEvent): MouseSelectionStyle | null {
  if (event.button !== 0 || event.detail !== 1 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
      view.posAtCoords(event, false) !== 0) return null
  let anchor = 0
  return {
    update({ changes }) {
      anchor = changes.mapPos(anchor, 1)
    },
    get(pointer) {
      const { pos, assoc } = view.posAndSideAtCoords(pointer, false)
      if (pos === anchor) return EditorSelection.create([EditorSelection.cursor(pos, assoc)])
      return EditorSelection.single(anchor, pos)
    },
  }
}

// CodeMirror places the row in the document. Vue owns its contents.
class LineEdge extends WidgetType {
  readonly host = shallowRef<HTMLElement>()

  constructor(readonly side: 'above' | 'below' | 'both') { super() }

  toDOM() {
    const host = document.createElement('div')
    host.className = 'line-edge ' + this.side
    this.host.value = host
    return host
  }

  destroy(host: HTMLElement) {
    if (this.host.value === host) this.host.value = undefined
  }
}

export function createLineEdges() {
  const top = new LineEdge('above')
  const bottom = new LineEdge('below')
  const combined = new LineEdge('both')
  function controls(window: TextWindow) {
    const { above, below } = longLineEdges(window)
    const both = above && below && window.source.doc.lines === 1
    const rows = []
    if (above && !both) rows.push(Decoration.widget({ widget: top, block: true, side: -1 }).range(0))
    if (below) {
      const widget = both ? combined : bottom
      rows.push(Decoration.widget({ widget, block: true, side: 1 }).range(window.source.doc.length))
    }
    return EditorView.decorations.of(Decoration.set(rows))
  }
  return { controls, widgets: [top, bottom, combined] }
}

export function destinationOffset(window: TextWindow, target: Destination) {
  const last = lastPart(window)
  if (target === 'end') return last.ref.end === last.size ? window.source.doc.length : undefined
  if ('offset' in target) return approximatePosition(window, target.offset)
  return localPosition(window, target)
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

export interface WindowEdit {
  changes: ChangeSet
  anchor: ReturnType<typeof captureAnchor>
}

// Sample on arrival, since the reader can move while the request is in flight.
export function appendChanges(view: EditorView, window: TextWindow, kind: AdjacentRead, part: FileSegment) {
  const direction = readDirection(kind)
  const { selection, doc } = view.state
  const range = selection.main
  const { visible } = measureViewport(view)
  const keep = !range.empty && (view.dom.matches(':active') || range.from <= visible.to && range.to >= visible.from)
  // Reading left moves the other rows offscreen. Keeping them would
  // also retain every piece of the long line between here and its end.
  const reading = kind === 'readingLeft' && !view.lineWrapping && visible.from === 0 ? { from: 0, to: 0 } : visible
  const { next, cut, added } = extendWindow(window, direction, part, reading, keep ? range : undefined)
  const updated = next.source.doc
  const changes = ChangeSet.of(direction === 'before' ? [
    { from: 0, insert: updated.slice(0, added) }, { from: doc.length - cut, to: doc.length },
  ] : [
    { from: 0, to: cut }, { from: doc.length, insert: updated.slice(updated.length - added) },
  ], doc.length)
  openBoundaryFolds(view, direction, cut)
  // Locating visible text can flush a pending scroll. Measure the
  // anchor after that and after unfolding, against the current layout.
  const anchor = captureAnchor(view, window, kind)
  return { next, edit: { changes, anchor } }
}

export function updateWindow(view: EditorView, window: TextWindow, effects: StateEffect<unknown>[], edit?: WindowEdit) {
  // Adding a gutter can change wrapping even without any edits.
  const anchor = edit?.anchor ?? captureAnchor(view, window)
  const changes = edit?.changes
  // Never leave a truncated selection after evicting one end of it.
  const cursor = view.state.selection.main
  const moved = changes && cursor.map(changes, 1)
  const selection = moved && (cursor.empty && !cursor.head || moved.to - moved.from < cursor.to - cursor.from)
    ? { anchor: moved.head } : undefined
  view.dispatch({ changes, effects, selection })
  restoreAnchor(view, anchor, changes)
}
