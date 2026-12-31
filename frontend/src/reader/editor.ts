import { foldedRanges } from '@codemirror/language'
import {
  ChangeSet, countColumn, EditorSelection, EditorState, Text, Transaction, type ChangeSpec, type StateEffect,
} from '@codemirror/state'
import { BlockType, Decoration, EditorView, lineNumbers, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { diffLines, type Change } from 'diff'

import type { TextEncoding } from '../api/file'
import type { TextPosition } from '../api/segment'

export function readOnly(current: () => EditorView) {
  return [
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    // While unfocused, CodeMirror can read a displaced DOM selection after
    // highlighting or infer a backward select-all. Keep select.pointer intact.
    EditorState.transactionFilter.of(tr => {
      if (!current().hasFocus && tr.selection && !tr.docChanged && !tr.effects.length &&
          tr.annotation(Transaction.userEvent) === 'select') {
        return []
      }
      return tr
    }),
    EditorView.domEventObservers({
      // Focus before a long press so redrawing matching words preserves the native selection.
      touchstart: (_event, view) => view.focus(),
      pointerdown(event, view) {
        if (event.pointerType !== 'mouse' || event.button !== 0) return
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
        const range = view.state.selection.main
        if (range.empty) return

        // Collapse before CodeMirror's mousedown so even a one-character drag starts a new selection.
        const anchor = view.posAtCoords(event)
        if (anchor !== null && anchor >= range.from && anchor <= range.to) {
          view.dispatch({ selection: { anchor } })
        }
      },
    }),
    indentation,
  ]
}

export function editorSnapshot(view: EditorView) {
  const { left, top } = view.scrollDOM.getBoundingClientRect()
  // Reading coordinates applies any pending scroll before we take the snapshot.
  const firstVisible = view.posAtCoords({ x: left, y: top + view.defaultLineHeight / 2 }, false)
  return {
    selection: view.state.selection,
    scroll: view.scrollSnapshot(),
    // A pixel offset within a wrapped line only applies to the same layout.
    wrapWidth: view.lineWrapping ? view.dom.clientWidth : 0,
    font: view.dom.style.getPropertyValue('--code-font'),
    firstVisible,
  }
}

export type EditorSnapshot = ReturnType<typeof editorSnapshot>

export function snapshotScroll(initial: EditorSnapshot, wrapWidth: number, font: string) {
  return initial.wrapWidth === wrapWidth && (!wrapWidth || initial.font === font)
    ? initial.scroll
    : EditorView.scrollIntoView(initial.firstVisible, { y: 'start', x: 'start', yMargin: 0 })
}

export function readingCenter(view: EditorView) {
  const { left, top, height } = view.scrollDOM.getBoundingClientRect()
  return view.posAtCoords({ x: left, y: top + Math.min(height, view.contentHeight) / 2 }, false)
}

// Keep the mapped text at its original height. Rounding prevents fractional
// scroll errors from accumulating as the file's tail moves between refreshes.
export function readingY(view: EditorView, position: number) {
  const rect = view.coordsAtPos(position)
  const box = view.scrollDOM.getBoundingClientRect()
  if (rect && rect.bottom > box.top && rect.top < box.bottom) return Math.round(rect.top - box.top)
}

export function restoreHorizontal(view: EditorView, center: number, left: number) {
  if (view.lineWrapping || !left) return
  // Apply the pending vertical jump before restoring the horizontal offset.
  view.coordsAtPos(center)
  view.scrollDOM.scrollLeft = left
}

// A document that fits without scrolling shows both edges. Keep its start.
export function atBottom(view: EditorView) {
  const { clientHeight, scrollHeight, scrollTop } = view.scrollDOM
  // Keyboard navigation can leave the padding below the last line offscreen.
  return clientHeight > 0 && scrollHeight > clientHeight + 1 && scrollTop > 0 &&
    scrollHeight - clientHeight - scrollTop <= view.documentPadding.bottom + 1
}

export function restoreBottom(view: EditorView, left: number) {
  view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length, { y: 'end' }) })
  alignBottom(view, left)
}

export function alignBottom(view: EditorView, left: number) {
  // Finish measuring wrapped lines before aligning the bottom of the line box.
  view.coordsAtPos(view.state.doc.length)
  view.scrollDOM.scrollTop = view.scrollDOM.scrollHeight
  if (!view.lineWrapping && view.state.doc.lines > 1) view.scrollDOM.scrollLeft = left
}

export function focusSource(view: EditorView) {
  // Before the jump's scroll event fires, CodeMirror can mistake reaching
  // the top for a focus-induced scroll and restore both previous offsets.
  const { scrollLeft, scrollTop } = view.scrollDOM
  view.focus()
  view.scrollDOM.scrollTo(scrollLeft, scrollTop)
}

export function updateDocument(view: EditorView, doc: Text, effects: StateEffect<unknown>[] = [], diskText?: {
  before: string; after: string
}) {
  const before = diskText ? diskText.before.replaceAll('\r\n', '\n') : view.state.doc.toString()
  const oldCenter = readingCenter(view)
  const mapped = mapReadingPosition(before, doc, {
    center: oldCenter, selection: view.state.selection, scrollLeft: view.scrollDOM.scrollLeft,
  }, diskText?.after)
  if (!mapped) {
    // A Diff's line numbers and original line endings can change independently of its displayed text.
    if (effects.length) view.dispatch({ effects })
    return false
  }
  const { changes, selection, center, scrollLeft } = mapped
  const bottom = diskText && atBottom(view)
  const y = diskText && !bottom ? readingY(view, oldCenter) : undefined
  const scroll = bottom ? EditorView.scrollIntoView(doc.length, { y: 'end' })
    : EditorView.scrollIntoView(center, y === undefined ? { y: 'center' } : { y: 'start', yMargin: y })
  view.dispatch({
    changes,
    // Explicitly setting the cursor inside a fold would open it, even for unrelated edits.
    selection: selection.eq(view.state.selection.map(changes)) ? undefined : selection,
    effects: [...effects, scroll],
  })
  if (bottom) alignBottom(view, scrollLeft)
  else restoreHorizontal(view, center, scrollLeft)
  return true
}

export function readingPosition(view: EditorView, source: ReturnType<typeof sourceDocument>, viewport?: ViewPosition) {
  const snapshot = editorSnapshot(view)
  return {
    ...snapshot,
    text: source.text,
    manualEncoding: source.manualEncoding,
    viewport: viewport ?? viewPosition(view, source, snapshot.firstVisible),
    atEnd: atBottom(view),
    folds: foldedRanges(view.state),
    center: readingCenter(view),
    scrollLeft: view.scrollDOM.scrollLeft,
  }
}

export type ReadingPosition = ReturnType<typeof readingPosition>

export type InitialPosition = (EditorSnapshot & Pick<ReadingPosition, 'folds'>) | (
  Pick<ReadingPosition, 'center' | 'selection' | 'folds' | 'scrollLeft'> & { scroll?: never }
)

function samePosition({ selection, scroll, wrapWidth, font, firstVisible, folds }: ReadingPosition) {
  return { selection, scroll, wrapWidth, font, firstVisible, folds }
}

export function restorePosition(
  position: ReadingPosition | undefined, source: ReturnType<typeof sourceDocument>, near?: number, disk = false,
): InitialPosition | undefined {
  if (!position) return
  if (position.text === source.text) return samePosition(position)

  // Compare in CodeMirror's coordinates, without the BOM or extra CR in CRLF.
  const before = position.text.replaceAll('\r\n', '\n')
  const mapped = near === undefined ? mapReadingPosition(before, source.doc, position, disk ? source.text : undefined)
    : mapWindow(before, source.doc, position, near, source.text.replaceAll('\r\n', '\n'))
  if (!mapped) return near === undefined ? samePosition(position) : undefined
  const { changes, ...next } = mapped
  return { ...next, folds: position.folds.map(changes) }
}

type ReadingAnchor = Pick<ReadingPosition, 'center' | 'scrollLeft' | 'selection'>

// Keep the unchanged span around the viewport even when the two
// documents cover different ranges of the file.
function mapWindow(before: string, doc: Text, saved: ReadingAnchor, near: number, after: string) {
  const from = Math.max(0, saved.center - 32)
  const context = before.slice(from, saved.center + 32)
  if (!context) return
  const expected = Math.max(0, near - (saved.center - from))
  const left = after.lastIndexOf(context, expected)
  const right = after.indexOf(context, expected)
  const at = left < 0 || (right >= 0 && right - expected < expected - left) ? right : left
  if (at < 0) return
  const shift = at - from
  let start = from, end = from + context.length
  while (start > 0 && before.charCodeAt(start - 1) === after.charCodeAt(start - 1 + shift)) start--
  while (end < before.length && before.charCodeAt(end) === after.charCodeAt(end + shift)) end++
  const changes = ChangeSet.of([
    { from: 0, to: start, insert: doc.slice(0, start + shift) },
    { from: end, to: before.length, insert: doc.slice(end + shift) },
  ], before.length)
  const center = saved.center + shift
  const range = saved.selection.main
  const selection = range.from >= start && range.to <= end
    ? EditorSelection.single(range.anchor + shift, range.head + shift) : EditorSelection.single(center)
  return { center, selection, changes, scrollLeft: saved.scrollLeft }
}

// Keep columns in unchanged text mappable, e.g. when a comment is appended to a selected line.
export function trimReplacement(from: number, before: string, insert: string): ChangeSpec {
  const limit = Math.min(before.length, insert.length)
  let prefix = 0, suffix = 0
  while (prefix < limit && before[prefix] === insert[prefix]) prefix++
  if (prefix && /[\uD800-\uDBFF]/.test(insert[prefix - 1]!)) prefix--
  while (suffix < limit - prefix && before[before.length - suffix - 1] === insert[insert.length - suffix - 1]) suffix++
  if (suffix && /[\uDC00-\uDFFF]/.test(insert[insert.length - suffix]!)) suffix--
  return { from: from + prefix, to: from + before.length - suffix, insert: insert.slice(prefix, insert.length - suffix) }
}

function lineChanges(before: string, parts: Change[]) {
  const edits: ChangeSpec[] = []
  let offset = 0
  for (let i = 0; i < parts.length;) {
    const part = parts[i]!
    if (!part.added && !part.removed) {
      offset += part.value.length
      i++
      continue
    }
    const start = offset
    let insert = ''
    do {
      const change = parts[i++]!
      if (change.added) insert += change.value
      else offset += change.value.length
    } while (parts[i]?.added || parts[i]?.removed)
    edits.push(trimReplacement(start, before.slice(start, offset), insert))
  }

  return ChangeSet.of(edits, before.length, '\n')
}

export function mapReadingPosition(
  before: string, doc: Text, position: ReadingAnchor, diskText?: string,
) {
  const after = diskText === undefined ? doc.toString() : diskText.replaceAll('\r\n', '\n')
  if (before === after) return
  // For an append, the unchanged prefix already identifies every old position.
  if (diskText && before && after.startsWith(before)) {
    const changes = ChangeSet.of({ from: before.length, insert: doc.slice(before.length) }, before.length)
    return { changes, selection: position.selection.map(changes, 1), center: position.center, scrollLeft: position.scrollLeft }
  }
  // diffLines tokenizes both inputs before starting its timeout. Bound
  // that allocation and use the same anchor as a window change for large texts.
  const large = diskText !== undefined && Math.max(before.length, after.length) > (1 << 20)
  if (large) {
    const mapped = mapWindow(before, doc, position, position.center, after)
    if (mapped) return mapped
  }
  const parts = large ? undefined : diffLines(before, after, { timeout: 25 })
  const changes = parts ? lineChanges(before, parts)
    : ChangeSet.of({ from: 0, to: before.length, insert: doc }, before.length)
  const { from, to } = position.selection.main
  let selection = position.selection.map(changes, 1)
  if (from !== to && before.slice(from, to) !== after.slice(selection.main.from, selection.main.to)) {
    selection = EditorSelection.single(selection.main.head)
  }
  // An insertion at the anchor belongs before the text the user was reading.
  let center = changes.mapPos(position.center, 1)
  if (!parts?.some(part => !part.added && !part.removed)) {
    // Fall back to the old line number without losing a selection that still matches within a line.
    let line = 1
    for (let i = before.indexOf('\n'); i >= 0 && i < position.center; i = before.indexOf('\n', i + 1)) line++
    center = doc.line(Math.min(line, doc.lines)).from
    if (selection.main.empty) selection = EditorSelection.single(center)
  }
  return { changes, center, scrollLeft: position.scrollLeft, selection }
}

export function needsNarrowTabs(line: string) {
  if (line.length <= 4000) return false
  let count = 0
  for (let i = line.indexOf('\t'); i >= 0; i = line.indexOf('\t', i + 1)) {
    if (++count > 4000) return true
  }
  return false
}

export function sourceDocument(text: string, encoding?: TextEncoding, manual = false) {
  // Disk text is already decoded without its signature. Git originals still include it.
  const source = !encoding && text.startsWith('\uFEFF') ? text.slice(1) : text
  const lines = source.split(/\r?\n/)
  const doc = Text.of(lines)
  const crlf = source.length - doc.length
  const newline = doc.lines === 1 ? 'none' : !crlf ? 'LF' : crlf === doc.lines - 1 ? 'CRLF' : 'mixed'

  const starts = new Uint32Array(doc.lines)
  // CodeMirror counts each line break as one unit, including CRLF.
  for (let i = 1; i < lines.length; i++) starts[i] = source.indexOf('\n', starts[i - 1]) + 1

  function originalOffset(position: number, line = doc.lineAt(position)) {
    return starts[line.number - 1]! + position - line.from
  }

  // Each surrogate pair adds one extra UTF-16 unit. Index those units once so
  // dragging a selection never has to rescan the selected text or the line.
  const lowSurrogates = Array.from(source.matchAll(/[\uDC00-\uDFFF]/g), match => match.index)
  function codePointOffset(offset: number) {
    let left = 0
    let right = lowSurrogates.length
    while (left < right) {
      const mid = Math.floor((left + right) / 2)
      if (lowSurrogates[mid]! < offset) left = mid + 1
      else right = mid
    }
    return offset - left
  }

  function positionAt(offset: number) {
    const line = doc.lineAt(offset)
    const cursor = codePointOffset(originalOffset(offset, line))
    const column = cursor - codePointOffset(starts[line.number - 1]!) + 1
    return { line: line.number, column, cursor }
  }

  function cursorPosition(state: EditorState) {
    const { head, anchor } = state.selection.main
    const { line, column, cursor } = positionAt(head)
    const selected = anchor === head ? 0 : Math.abs(cursor - codePointOffset(originalOffset(anchor)))
    return [line, column, selected] as const
  }

  function copyText(state: EditorState) {
    const selection = state.selection.main
    const { from, to } = selection.empty ? wholeLine(state, selection.head) : selection
    return source.slice(originalOffset(from), originalOffset(to))
  }

  return {
    text: source, doc, encoding: encoding ?? 'utf-8', manualEncoding: manual ? encoding : undefined,
    newline, positionAt, cursorPosition, copyText,
    limitedTabs: lines.some(needsNarrowTabs),
  } as const
}

export function columnOffset(doc: Text, number: number, column: number, clamp = false) {
  if (!Number.isInteger(number) || number < 1 || number > doc.lines) return
  const line = doc.line(number)
  let anchor = line.from
  let current = 1
  for (const char of line.text) {
    if (current === column) break
    anchor += char.length
    current++
  }
  if (clamp || current === column) return anchor
}

function reveal(view: EditorView, start: number, end = start) {
  // Keep the cursor (and copied location links) at the start of the match.
  view.dispatch({ selection: { anchor: end, head: start }, effects: EditorView.scrollIntoView(start, { y: 'center' }) })
}

export function jumpTo(view: EditorView, number: number, column: number) {
  const offset = columnOffset(view.state.doc, number, column)
  if (offset === undefined) return false
  reveal(view, offset)
  return true
}

export function jumpToMatch(view: EditorView, line: number, column: number, length: number) {
  const { doc } = view.state
  const offset = (col: number) => columnOffset(doc, line, col, true) ?? doc.length
  reveal(view, offset(column), offset(column + length))
}

export type LineView = { line: number; column: number; top: number; left: number }
export type SegmentPosition = { offset: number; left: number; center?: TextPosition; cursor?: TextPosition }
export type ViewPosition = LineView | SegmentPosition

export function viewPosition(view: EditorView, source: ReturnType<typeof sourceDocument>, first?: number): LineView {
  const [line, column] = source.cursorPosition(view.state)
  if (first === undefined) {
    const { left, top } = view.scrollDOM.getBoundingClientRect()
    first = view.posAtCoords({ x: left, y: top + view.defaultLineHeight / 2 }, false)
  }
  return { line, column, top: source.doc.lineAt(first).number, left: view.scrollDOM.scrollLeft }
}

// The cursor may be far outside the viewport. Restore both independently.
export function revisit(view: EditorView, position: LineView) {
  const { doc, selection } = view.state
  const anchor = columnOffset(doc, Math.min(position.line, doc.lines), position.column, true)!
  const first = doc.line(Math.min(position.top, doc.lines)).from
  view.dispatch({
    selection: selection.main.head === anchor ? undefined : { anchor },
    effects: EditorView.scrollIntoView(first, { y: 'start', yMargin: 0 }),
  })
  if (!view.lineWrapping) {
    view.coordsAtPos(first)
    view.scrollDOM.scrollLeft = position.left
  }
}

function wholeLine(state: EditorState, position: number) {
  const line = state.doc.lineAt(position)
  return { from: line.from, to: Math.min(state.doc.length, line.to + 1) }
}

export function numberGutter(first = 1) {
  return lineNumbers({
    formatNumber: number => String(number + first - 1),
    domEventHandlers: {
      click(view, line, event) {
        // A drag between two gutter cells targets their shared container on release.
        if (event.target === event.currentTarget) return false
        const { state } = view
        const target = wholeLine(state, line.from)
        const { anchor, head } = state.selection.main
        const start = event instanceof MouseEvent && event.shiftKey
          ? wholeLine(state, anchor > head ? anchor - 1 : anchor)
          : target
        const selection = target.from > start.from
          ? { anchor: start.from, head: target.to }
          : { anchor: start.to, head: target.from }
        view.dispatch({ selection })
        view.focus()
        return true
      },
    },
  })
}

// CodeMirror sizes long-line spacers in single character widths. Large runs of
// tabs can otherwise keep the editor remeasuring without reaching the cursor.
const narrowTabs = Decoration.line({ attributes: { style: 'tab-size: 1; --continuation: 0ch' } })
const partialLine = Decoration.line({ attributes: { style: '--continuation: 0ch' } })

function lineIndents({ doc, tabSize }: EditorState) {
  const indents = new Uint32Array(doc.lines)
  let previous = -1, i = -1
  for (const line of doc.iterLines()) {
    i++
    const first = line.search(/[^ \t]/)
    if (first < 0) continue
    const width = countColumn(line, tabSize, first)
    indents[i] = width
    // Carry only the guides shared by both sides of a run of blank lines.
    if (previous >= 0 && i > previous + 1) {
      indents.fill(Math.min(indents[previous]!, width), previous + 1, i)
    }
    previous = i
  }
  return indents
}

function indentLines(view: EditorView, indents: Uint32Array) {
  const marks = []
  for (const block of view.viewportLineBlocks) {
    if (block.type !== BlockType.Text) continue
    const line = view.state.doc.lineAt(block.from)
    if (needsNarrowTabs(line.text)) {
      marks.push(narrowTabs.range(line.from))
      continue
    }
    // A partial line contains CodeMirror spacers sized for the full wrapping width.
    if (!view.visibleRanges.some(range => range.from <= line.from && line.to <= range.to)) {
      marks.push(partialLine.range(line.from))
      continue
    }
    const width = indents[line.number - 1]
    if (!width) continue
    const attributes = { style: `--indent: ${width}ch` }
    marks.push(Decoration.line({ attributes, class: 'cm-indented' }).range(line.from))
  }
  return Decoration.set(marks)
}

const indentation = ViewPlugin.define(view => {
  let indents = lineIndents(view.state)
  return {
    decorations: indentLines(view, indents),
    update(update: ViewUpdate) {
      const changed = update.docChanged || update.startState.tabSize !== update.state.tabSize
      if (changed) indents = lineIndents(update.state)
      if (changed || update.viewportChanged) this.decorations = indentLines(view, indents)
    },
  }
}, { decorations: plugin => plugin.decorations })
