import { Compartment, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { watch } from 'vue'

import { whitespace } from './reader'

const spaces = Decoration.mark({ class: 'cm-spaces' })
const tab = Decoration.mark({ class: 'cm-highlightTab' })

function visibleMarks(view: EditorView, mode: typeof whitespace.value) {
  const selection = mode === 'selection' ? view.state.selection.main : undefined
  if (selection?.empty) return Decoration.none
  const marks: Range<Decoration>[] = []
  for (let { from, to } of view.visibleRanges) {
    if (selection) {
      from = Math.max(from, selection.from)
      to = Math.min(to, selection.to)
    }
    for (let pos = from; pos < to;) {
      const line = view.state.doc.lineAt(pos)
      const { text } = line
      let start = pos - line.from
      const end = Math.min(to, line.to) - line.from
      pos = line.to + 1

      // A visible range can end in the middle of a folded or very long line.
      if (mode === 'trailing') {
        let first = text.length
        while (first > start && (text[first - 1] === ' ' || text[first - 1] === '\t')) first--
        start = first
      }
      for (const match of text.slice(start, end).matchAll(/ +|\t/g)) {
        const i = start + match.index
        const run = match[0]
        if (mode === 'boundary' && run === ' ' &&
            /[^ \t]/.test(text.charAt(i - 1)) && /[^ \t]/.test(text.charAt(i + 1))) continue
        const offset = line.from + i
        marks.push((run === '\t' ? tab : spaces).range(offset, offset + run.length))
      }
    }
  }
  return Decoration.set(marks)
}

function markers(mode: typeof whitespace.value) {
  if (mode === 'none') return []
  return ViewPlugin.define(view => ({
    decorations: visibleMarks(view, mode),
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || (mode === 'selection' && update.selectionSet)) {
        this.decorations = visibleMarks(view, mode)
      }
    },
  }), { decorations: plugin => plugin.decorations })
}

export function useWhitespace(view: () => EditorView | undefined) {
  const slot = new Compartment()
  watch(whitespace, mode => view()?.dispatch({ effects: slot.reconfigure(markers(mode)) }))
  return () => slot.of(markers(whitespace.value))
}
