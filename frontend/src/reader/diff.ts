import { presentableDiff } from '@codemirror/merge'
import { ChangeSet, Text, type ChangeSpec, type EditorState, type Range } from '@codemirror/state'
import { BlockType, Decoration, EditorView, GutterMarker, gutter, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view'
import { ArrowDown, ArrowUp, UnfoldVertical, type LucideIcon } from '@lucide/vue'
import { h, render } from 'vue'

import type { Comparison } from '../api/git'
import { displayPath } from '../files/directory'
import { contextSide } from './context'
import { needsNarrowTabs } from './editor'
import type { DiffContext, Expansion } from './reader'

export function diffPath({ old, new: next }: Comparison) {
  return (old.path === next.path ? '' : displayPath(old.path) + ' → ') + displayPath(next.path)
}

type Replacement = { start: number; middle: number; end: number }

interface Row {
  old: number
  next: number
  from: number
  text: string
  ending: string
  block?: Replacement
  partner?: Row
  showEnding?: boolean
  marks?: Range<Decoration>[]
}

class Numbers extends GutterMarker {
  constructor(readonly row: Row) { super() }

  eq(other: Numbers) { return this.row === other.row }

  toDOM() {
    const { old, next } = this.row
    const marker = document.createElement('span')
    marker.className = 'diff-numbers' + (!old ? ' added' : !next ? ' removed' : '')
    for (const value of [old, next, !old ? '+' : !next ? '−' : '']) {
      const part = document.createElement('span')
      if (value) part.textContent = String(value)
      marker.appendChild(part)
    }
    return marker
  }
}

class Note extends WidgetType {
  constructor(readonly label: string) { super() }

  toDOM() {
    const element = document.createElement('span')
    element.className = 'diff-ending'
    element.textContent = this.label
    return element
  }
}

type Gap = { from: number; first: number; last: number }
type GapControls = {
  expand: (count: number) => string
  above: string
  below: string
  disabled: boolean
  show: (range: Expansion) => void
}

class FoldedLines extends WidgetType {
  constructor(readonly gap: Gap, readonly total: number, readonly controls: GapControls) { super() }

  toDOM() {
    const { first, last } = this.gap
    const count = last - first + 1
    const step = 20
    const bar = document.createElement('div')
    bar.className = 'diff-gap'
    const action = (title: string, first: number, last: number) => ({
      title, 'aria-label': title, disabled: this.controls.disabled,
      onClick: () => this.controls.show({ first, last }),
    })
    const icon = (arrow: LucideIcon) => h(arrow, { size: 14 })
    const title = this.controls.expand(count)
    const expand = action(title, first, last)
    const label = h('span', { class: 'diff-gap-label' }, title)
    const arrows = []
    if (count <= step) {
      arrows.push(icon(first === 1 ? ArrowUp : last === this.total ? ArrowDown : UnfoldVertical))
    } else {
      if (first > 1) arrows.push(h('button', action(this.controls.below, first, first + step - 1), [icon(ArrowDown)]))
      if (last < this.total) arrows.push(h('button', action(this.controls.above, last - step + 1, last), [icon(ArrowUp)]))
    }
    const directions = h('span', { class: 'diff-gap-arrows' }, arrows)
    render(count <= step
      ? h('button', expand, [directions, label])
      : h('div', [directions, h('button', expand, [label])]), bar)
    return bar
  }

  destroy(bar: HTMLElement) {
    render(null, bar)
  }
}

const added = Decoration.line({ class: 'added' })
const removed = Decoration.line({ class: 'removed' })
const highlight = Decoration.mark({ class: 'diff-highlight' })

// Maximize similarity without rearranging Git's rows. An insertion at the start
// of a replacement should not shift every subsequent character comparison.
function pairLines(removed: Row[], added: Row[]) {
  function pairs(row: Row) {
    const text = row.text.slice(0, 256).trim()
    if (text.length < 2) return new Set([text])
    const tokens = new Set<string>()
    for (let i = 1; i < text.length; i++) tokens.add(text.slice(i - 1, i + 1))
    return tokens
  }
  const left = removed.map(pairs), right = added.map(pairs)
  const scores = Array.from({ length: left.length + 1 }, () => new Float64Array(right.length + 1))
  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j <= right.length; j++) {
      const a = left[i - 1]!, b = right[j - 1]!
      let common = 0
      for (const token of a) if (b.has(token)) common++
      const similarity = 2 * common / Math.max(1, a.size + b.size)
      scores[i]![j] = Math.max(scores[i - 1]![j]!, scores[i]![j - 1]!, scores[i - 1]![j - 1]! + similarity)
    }
  }
  const result: [Row, Row][] = []
  let i = left.length, j = right.length
  while (i && j) {
    if (scores[i]![j] === scores[i - 1]![j]) i--
    else if (scores[i]![j] === scores[i]![j - 1]) j--
    else result.push([removed[--i]!, added[--j]!])
  }
  return result
}

function prepareBlock(rows: Row[], { start, middle, end }: Replacement) {
  const deleted = middle - start, inserted = end - middle
  let mixed = false
  for (let i = start + 1; i < end; i++) {
    if (rows[i]!.ending !== rows[start]!.ending) {
      mixed = true
      break
    }
  }
  for (let i = start; i < end; i++) {
    rows[i]!.block = undefined
    rows[i]!.showEnding = mixed
  }

  function pair(a: Row, b: Row) {
    a.partner = b
    b.partner = a
  }
  // A batch of in-place edits needs no quadratic similarity matrix.
  if (deleted === inserted) {
    for (let i = 0; i < deleted; i++) pair(rows[start + i]!, rows[middle + i]!)
  } else if (deleted + inserted <= 100) {
    for (const [a, b] of pairLines(rows.slice(start, middle), rows.slice(middle, end))) pair(a, b)
  }
}

function markPair(a: Row, b: Row) {
  a.marks = []
  b.marks = []
  const length = a.text.length + b.text.length
  if (length > 4000 || a.text === b.text) return
  const changes = presentableDiff(a.text, b.text, { scanLimit: 100, timeout: 3 })
  // Keep just the line colors when most of the two lines would be highlighted.
  const changed = changes.reduce((sum, c) => sum + (c.toA - c.fromA) + (c.toB - c.fromB), 0)
  if (changed > length / 2 && a.text.trim() !== b.text.trim()) return
  for (const { fromA, toA, fromB, toB } of changes) {
    if (fromA < toA) a.marks.push(highlight.range(a.from + fromA, a.from + toA))
    if (fromB < toB) b.marks.push(highlight.range(b.from + fromB, b.from + toB))
  }
}

function visibleMarks(view: EditorView, rows: Row[]) {
  const marks: Range<Decoration>[] = []
  for (const block of view.viewportLineBlocks) {
    if (block.type !== BlockType.Text) continue
    const row = rows[view.state.doc.lineAt(block.from).number - 1]
    if (!row || (row.old && row.next)) continue
    if (row.block) prepareBlock(rows, row.block)
    marks.push((row.old ? removed : added).range(row.from))
    if (row.showEnding && row.ending) {
      const label = row.ending === '\n' ? 'LF' : 'CRLF'
      marks.push(Decoration.widget({ widget: new Note(label), side: 1 }).range(row.from + row.text.length))
    }
    if (row.partner && !row.marks) {
      if (row.old) markPair(row, row.partner)
      else markPair(row.partner, row)
    }
    if (row.marks) marks.push(...row.marks)
  }
  return Decoration.set(marks, true)
}

export function diffDocument(diff: Comparison, context: DiffContext | undefined, choose: (row: Row, event: MouseEvent) => void) {
  const rows: Row[] = []
  const hunks: { from: number; change: number; to: number }[] = []
  const gaps: Gap[] = []
  const unterminated: number[] = []
  const total = contextSide(diff).lines
  let offset = 0
  let old = 1, next = 1

  function append(raw: string, old: number, next: number) {
    const ending = raw.endsWith('\r\n') ? '\r\n' : raw.endsWith('\n') ? '\n' : ''
    const text = raw.slice(0, raw.length - ending.length)
    rows.push({ old, next, from: offset, text, ending })
    if (!ending) unterminated.push(offset + text.length)
    offset += text.length + 1
  }

  function gap(end: number) {
    const start = diff.ignoreWhitespace ? next : old
    let first = start
    if (context?.shown) {
      for (let line = start; line < end; line++, old++, next++) {
        if (context.shown !== 'all' && !context.shown[line - 1]) continue
        if (first < line) gaps.push({ from: offset, first, last: line - 1 })
        append(context.lines[line - 1]!, old, next)
        first = line + 1
      }
    }
    if (first < end) gaps.push({ from: offset, first, last: end - 1 })
  }

  for (const hunk of diff.hunks) {
    gap(diff.ignoreWhitespace ? hunk.newStart : hunk.oldStart)
    old = hunk.oldStart
    next = hunk.newStart
    const start = rows.length
    for (const line of hunk.lines) {
      append(line.slice(1), line[0] === '+' ? 0 : old++, line[0] === '-' ? 0 : next++)
    }

    const blockStart = rows[start]!.from
    let change: number | undefined
    for (let i = start; i < rows.length;) {
      if (rows[i]!.old && rows[i]!.next) { i++; continue }
      change ??= rows[i]!.from
      const first = i
      while (i < rows.length && !rows[i]!.next) i++
      const middle = i
      while (i < rows.length && !rows[i]!.old) i++
      if (first < middle && middle < i) {
        // Only align a replacement the first time it enters the viewport.
        const block = { start: first, middle, end: i }
        for (let j = first; j < i; j++) rows[j]!.block = block
      }
    }
    hunks.push({ from: blockStart, change: change!, to: offset })
  }
  if (total) gap(total + 1)

  const lines = rows.map(row => row.text)
  if (rows.at(-1)?.ending) lines.push('')
  const doc = Text.of(lines)

  function notes(controls: GapControls, noNewline: string) {
    const marks = gaps.map(gap => Decoration.widget({
      widget: new FoldedLines(gap, total, controls), block: true, side: -1,
    }).range(Math.min(doc.length, gap.from)))
    for (const from of unterminated) {
      marks.push(Decoration.widget({ widget: new Note(noNewline), side: 1 }).range(from))
    }
    return EditorView.decorations.of(Decoration.set(marks, true))
  }

  // CodeMirror uses one offset for every line break, even when the original
  // had CRLF or when a version without a final newline meets the other side.
  function copy(_text: string, state: EditorState) {
    const { from, to, empty } = state.selection.main
    const first = doc.lineAt(from).number - 1
    if (empty) return rows[first] ? rows[first].text + rows[first].ending : ''
    const parts = []
    for (let i = first; i < rows.length && rows[i]!.from < to; i++) {
      const row = rows[i]!
      parts.push(row.text.slice(Math.max(0, from - row.from), to - row.from))
      if (to > row.from + row.text.length) parts.push(row.ending)
    }
    return parts.join('')
  }

  const extensions = [
    EditorView.clipboardOutputFilter.of(copy),
    gutter({
      class: 'diff-gutter',
      domEventHandlers: {
        click(_view, line, event) {
          const row = rows[doc.lineAt(line.from).number - 1]
          if (!row || !(event instanceof MouseEvent) || event.target === event.currentTarget) return false
          choose(row, event)
          return true
        },
      },
      lineMarker(_view, line) {
        const row = rows[doc.lineAt(line.from).number - 1]
        return row ? new Numbers(row) : null
      },
    }),
    ViewPlugin.define(view => ({
      decorations: visibleMarks(view, rows),
      update(update: ViewUpdate) {
        if (update.viewportChanged) this.decorations = visibleMarks(update.view, rows)
      },
    }), { decorations: plugin => plugin.decorations }),
  ]
  return { doc, rows, hunks, gaps, extensions, notes, limitedTabs: lines.some(needsNarrowTabs) }
}

type DiffDocument = ReturnType<typeof diffDocument>

// On a single version, expanding only inserts rows, and folding only removes
// them. Match by source coordinates so repeated code can't move the selection.
export function contextChanges(before: DiffDocument, after: DiffDocument) {
  const adding = after.rows.length > before.rows.length
  const longer = adding ? after : before
  const shorter = adding ? before : after
  const edits: ChangeSpec[] = []
  let j = 0
  for (let i = 0; j < longer.rows.length; i++, j++) {
    const match = shorter.rows[i]
    const start = longer.rows[j]!.from
    while (j < longer.rows.length &&
      (match?.old !== longer.rows[j]!.old || match.next !== longer.rows[j]!.next)) j++
    const end = longer.rows[j]?.from ?? longer.doc.length
    if (end > start) {
      edits.push(adding
        ? { from: match?.from ?? shorter.doc.length, insert: longer.doc.slice(start, end) }
        : { from: start, to: end })
    }
  }
  return ChangeSet.of(edits, before.doc.length)
}
