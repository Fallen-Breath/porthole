import { presentableDiff } from '@codemirror/merge'
import { Text, type EditorState, type Range } from '@codemirror/state'
import { BlockType, Decoration, EditorView, GutterMarker, gutter, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view'

import type { Comparison, DiffSide } from '../api/git'
import { displayPath } from '../files/directory'
import { indentation, lineLayout } from './editor'

export function sideSource(side: DiffSide) {
  return side.source === 'head' && !side.commit ? 'git.unborn' : 'git.diff.' + side.source
}

export function sideMode(side: DiffSide) {
  if (side.mode === '120000') return 'git.diff.link'
  if (side.mode === '160000') return 'git.diff.submodule'
  return side.mode === '100755' ? 'git.diff.executable' : 'git.diff.file'
}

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
  constructor(readonly label: string, readonly block = false) { super() }

  toDOM() {
    const element = document.createElement(this.block ? 'div' : 'span')
    element.className = this.block ? 'diff-gap' : 'diff-ending'
    element.textContent = this.label
    return element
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

export function diffDocument(diff: Comparison) {
  const rows: Row[] = []
  const gaps: { from: number; count: number }[] = []
  const unterminated: number[] = []
  let offset = 0
  let old = 1, next = 1
  function gap(count: number) {
    if (count > 0) gaps.push({ from: offset, count })
  }

  for (const hunk of diff.hunks) {
    gap(hunk.oldStart - old)
    old = hunk.oldStart
    next = hunk.newStart
    const start = rows.length
    for (const line of hunk.lines) {
      const ending = line.endsWith('\r\n') ? '\r\n' : line.endsWith('\n') ? '\n' : ''
      const text = line.slice(1, line.length - ending.length)
      rows.push({
        old: line[0] === '+' ? 0 : old++, next: line[0] === '-' ? 0 : next++,
        from: offset, text, ending,
      })
      if (!ending) unterminated.push(offset + text.length)
      offset += text.length + 1
    }

    for (let i = start; i < rows.length;) {
      if (rows[i]!.old && rows[i]!.next) { i++; continue }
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
  }
  if (diff.old.lines) gap(diff.old.lines - old + 1)

  const lines = rows.map(row => row.text)
  if (rows.at(-1)?.ending) lines.push('')
  const doc = Text.of(lines)

  function notes(hidden: (count: number) => string, noNewline: string) {
    const marks = gaps.map(({ from, count }) => Decoration.widget({
      widget: new Note(hidden(count), true), block: true, side: -1,
    }).range(Math.min(doc.length, from)))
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

  const layout = lineLayout(lines)
  const extensions = [
    indentation(layout),
    EditorView.clipboardOutputFilter.of(copy),
    gutter({
      class: 'diff-gutter',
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
  return { doc, extensions, notes, limitedTabs: layout.limitedTabs.size > 0 }
}
