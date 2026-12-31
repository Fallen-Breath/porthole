import type { ChangeSet } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

import { atBottom, readingCenter, restoreBottom, restoreHorizontal } from '../editor'
import type { AdjacentRead } from './requests'
import {
  byteOffsetAt, firstPart, lastPart, longLineEdges, prefetchEdges, type Destination, type Direction, type TextWindow,
} from './window'

function atStart(view: EditorView) {
  const { scrollLeft, scrollTop } = view.scrollDOM
  return scrollTop <= view.documentPadding.top + view.defaultLineHeight / 2 && scrollLeft <= 1
}

function textBounds(view: EditorView) {
  const box = view.scrollDOM.getBoundingClientRect()
  const gutter = view.dom.querySelector('.cm-gutters')?.getBoundingClientRect()
  const width = view.scrollDOM.clientWidth
  return { box, width, inset: gutter?.width ?? 0, left: gutter?.right ?? box.left, right: box.left + width }
}

// Share measurements only within one layout. Ordinary vertical scrolling
// rarely needs to locate the first and last visible characters.
export function measureViewport(view: EditorView) {
  let bounds: ReturnType<typeof textBounds> | undefined
  let area: ReturnType<typeof readingArea> | undefined
  return {
    view,
    get bounds() { return bounds ??= textBounds(view) },
    get area() { return area ??= readingArea(view, this.bounds) },
    get visible() { return visibleText(view, this.area) },
  }
}

type Viewport = ReturnType<typeof measureViewport>

// A short last line can be entirely to the left of the reader when
// scrolling through a much wider line above it.
function nearLineEnd(viewport: Viewport, margin: number) {
  const { view } = viewport
  if (view.lineWrapping) return true
  const end = view.coordsAtPos(view.state.doc.length)
  const { left, right } = viewport.bounds
  return end !== null && end.right >= left - margin && end.right <= right + margin
}

export function atFileEnd(view: EditorView, window: TextWindow) {
  if (lastPart(window).end !== window.info.size) return false
  // Follow columns of an unwrapped log even when its last character is offscreen.
  if (atBottom(view)) return true
  return firstPart(window).start > 0 && view.scrollDOM.scrollHeight <= view.scrollDOM.clientHeight &&
    nearLineEnd(measureViewport(view), 1)
}

export function layoutViewport(view: EditorView, edgeHost?: HTMLElement) {
  let viewport = measureViewport(view)
  if (edgeHost) {
    const width = viewport.bounds.width + 'px'
    const inset = viewport.bounds.inset + 'px'
    const { style } = edgeHost
    if (style.getPropertyValue('--edge-width') !== width || style.getPropertyValue('--edge-inset') !== inset) {
      style.setProperty('--edge-width', width)
      style.setProperty('--edge-inset', inset)
      viewport = measureViewport(view)
    }
  }
  // CodeMirror estimates the width of offscreen text. With mixed-width
  // characters the horizontal scrollbar can run past the last glyph.
  const { doc } = view.state
  if (view.lineWrapping || doc.lines !== 1 || !doc.length || !view.scrollDOM.scrollLeft) return viewport
  const end = view.coordsForChar(doc.length - 1)
  if (end && end.right < viewport.bounds.left) {
    view.dispatch({ effects: EditorView.scrollIntoView(doc.length, { x: 'end' }) })
    return measureViewport(view)
  }
  return viewport
}

function alignEdge(view: EditorView, end: boolean) {
  // CodeMirror aligns the glyph, which can leave some of the line box
  // outside the viewport. Finish its pending layout before aligning the edge.
  view.coordsAtPos(end ? view.state.doc.length : 0)
  view.scrollDOM.scrollTop = end ? view.scrollDOM.scrollHeight : 0
}

export function reveal(view: EditorView, offset: number, target: Destination) {
  const head = target !== 'end' && 'offset' in target && !target.offset
  view.dispatch({
    selection: { anchor: offset },
    effects: EditorView.scrollIntoView(offset, {
      y: head ? 'start' : target === 'end' ? 'end' : 'center',
      x: target === 'end' ? 'end' : 'nearest',
    }),
  })
  if (target === 'end' || head) alignEdge(view, !head)
  if (!view.lineWrapping && view.state.doc.lineAt(offset).from === offset) {
    view.coordsAtPos(offset)
    view.scrollDOM.scrollLeft = 0
  }
}

// CodeMirror's viewport can span an entire logical line, even when
// most of it is represented by spacers outside the visible area.
function readingArea(view: EditorView, { box, left, right }: ReturnType<typeof textBounds>) {
  const scroller = view.scrollDOM
  const origin = view.documentTop
  const padding = view.documentPadding
  const above = view.contentDOM.querySelector<HTMLElement>('.line-edge.above')?.offsetHeight ?? 0
  const below = view.contentDOM.querySelector<HTMLElement>('.line-edge:not(.above)')?.offsetHeight ?? 0
  let top = Math.max(box.top, origin + above)
  let bottom = Math.min(box.top + scroller.clientHeight, origin + view.contentHeight - padding.top - padding.bottom - below)
  // After horizontal scrolling, a short heading or footer can be
  // entirely off the left edge. Anchor to a row that still has text.
  if (scroller.scrollLeft && !view.lineWrapping && view.state.doc.lines > 1) {
    const rows = view.viewportLineBlocks.filter(row => row.bottom + origin > top && row.top + origin < bottom)
    const hasText = (row: { to: number }) => (view.coordsAtPos(row.to)?.right ?? left) >= left
    const first = rows.find(hasText)
    if (first) {
      top = Math.max(top, origin + first.top)
      bottom = Math.min(bottom, origin + rows.reverse().find(hasText)!.bottom)
    }
  }
  return { top, bottom, left, right, box }
}

export function segmentCenter(viewport: Viewport) {
  const { view } = viewport
  if (!view.scrollDOM.scrollLeft && !view.contentDOM.querySelector('.line-edge')) return readingCenter(view)
  const { left, right, top, bottom } = viewport.area
  return view.posAtCoords({ x: view.scrollDOM.scrollLeft ? (left + right) / 2 : left, y: (top + bottom) / 2 }, false)
}

function visibleText(view: EditorView, { left, right, top, bottom }: ReturnType<typeof readingArea>) {
  return {
    from: view.posAtCoords({ x: left, y: top + 1 }, false),
    to: view.posAtCoords({ x: right - 1, y: bottom - 1 }, false),
  }
}

export function readingTarget(viewport: Viewport, window: TextWindow) {
  if (atFileEnd(viewport.view, window)) return 'end' as const
  if (!firstPart(window).start && atStart(viewport.view)) return { offset: 0 }
  return { offset: byteOffsetAt(window, segmentCenter(viewport)) }
}

export function wrapPosition(view: EditorView, window: TextWindow) {
  const viewport = measureViewport(view)
  // At a long-line control the row can grow to thousands of screen
  // lines. Keep its visible start in reach when wrapping it.
  if (!view.lineWrapping && !view.scrollDOM.scrollLeft) {
    const { above, below } = longLineEdges(window)
    const { doc } = view.state
    const { visible } = viewport
    if (above && visible.from <= doc.line(1).to) return 0
    const last = doc.line(doc.lines)
    if (below && visible.to >= last.from) return last.from
  }
  return segmentCenter(viewport)
}

export function captureAnchor(view: EditorView, window: TextWindow, kind?: AdjacentRead) {
  const viewport = measureViewport(view)
  const { top, bottom, left: gutter, right, box } = viewport.area
  const pos = view.posAtCoords({
    x: view.lineWrapping ? gutter : (gutter + right) / 2,
    y: top + view.defaultLineHeight / 2,
  }, false)
  const rect = view.coordsAtPos(pos)
  const left = view.scrollDOM.scrollLeft
  const row = window.source.doc.lineAt(pos)
  const horizontal = kind === 'readingLeft' ? 'readingLeft'
    : left > 0 && view.posAtCoords({ x: right - 1, y: bottom - 1 }, false) <= row.to ? 'text' : 'scroll'
  const pinned = atFileEnd(view, window)
  return { pos, column: pos - row.from, rect, top: box.top, gutter, left, horizontal, pinned } as const
}

// Wrapped-line spacers are estimates until CodeMirror has drawn the new window.
export function restoreWrappedLine(view: EditorView, pos: number, y: number) {
  view.dispatch({ effects: EditorView.scrollIntoView(pos, {
    y: 'start', yMargin: Math.max(0, y), x: 'nearest', xMargin: 0,
  }) })
  const actual = view.coordsAtPos(pos)
  if (actual) view.scrollDOM.scrollTop += actual.top - view.scrollDOM.getBoundingClientRect().top - y
}

export function restoreAnchor(view: EditorView, anchor: ReturnType<typeof captureAnchor>, changes?: ChangeSet) {
  const { pos, column, rect, top, gutter, left, horizontal, pinned } = anchor
  const mapped = changes ? changes.mapPos(pos, 1) : pos
  // A prefix added to or removed from this row changes its columns.
  const start = view.state.doc.lineAt(mapped).from
  const shifted = !view.lineWrapping && mapped - start !== column
  const followText = shifted && horizontal !== 'scroll'
  if (pinned && !shifted) return restoreBottom(view, left)
  if (rect) {
    const yMargin = Math.max(0, rect.top - top)
    if (view.lineWrapping) return restoreWrappedLine(view, mapped, rect.top - top)
    if (followText) {
      view.dispatch({ effects: EditorView.scrollIntoView(mapped, {
        y: 'start', yMargin, x: 'start', xMargin: Math.max(0, rect.left - gutter),
      }) })
    } else {
      // Extending the first row during vertical reading must not push
      // the following rows off the left side of the screen.
      view.dispatch({ effects: EditorView.scrollIntoView(shifted ? start : mapped, {
        y: 'start', yMargin, x: 'nearest', xMargin: 0,
      }) })
    }
    if (horizontal === 'readingLeft' && !view.lineWrapping) {
      view.coordsAtPos(mapped)
      view.scrollDOM.scrollLeft -= view.scrollDOM.clientWidth * .75
    }
  }
  if (!followText) restoreHorizontal(view, mapped, left)
}

export function approachingEdge(viewport: Viewport, window: TextWindow): Direction | undefined {
  const { view } = viewport
  const { scrollTop, scrollHeight, clientHeight, scrollLeft, clientWidth } = view.scrollDOM
  const distance = scrollHeight - clientHeight
  if (clientHeight <= 0 || clientWidth <= 0) return
  const first = firstPart(window)
  const last = lastPart(window)
  const threshold = Math.min(distance / 3, clientHeight * 3)
  const nearTop = scrollTop <= threshold && first.start > 0
  const nearBottom = distance - scrollTop <= threshold && last.end < window.info.size
  if (!nearTop && !nearBottom) return

  const { before, after } = prefetchEdges(window, viewport.visible)
  const { above, below } = longLineEdges(window)
  if (nearBottom && after && (!below || nearLineEnd(viewport, clientWidth * 3))) return 'after'
  if (!nearTop || !before) return
  if (view.lineWrapping || !above) return 'before'
  // At a long line's tail, prepending shifts only that line. Leave the
  // following rows aligned until the reader explicitly asks to read left.
  if (view.state.doc.lines === 1 && scrollLeft && scrollLeft <= clientWidth * 3) return 'before'
}
