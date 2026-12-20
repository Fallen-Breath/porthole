import { diffArrays } from 'diff'

import type { Comparison } from '../api/git'
import type { DiffContext, DiffPage, Expansion } from './reader'

export function originalLines(text: string) {
  // Preserve CRLF and a missing final newline when inserting context.
  return text.split(/(?<=\n)/)
}

export function hasContext(diff: Comparison) {
  return diff.hunks.length > 0 && diff.hunks.reduce((n, hunk) => n + hunk.oldLines, 0) < diff.old.lines
}

export function expanded(context?: DiffContext) {
  return context?.shown === 'all' || !!context?.shown?.includes(1)
}

export function expand(lines: string[], range: Expansion, previous?: DiffContext): DiffContext {
  if (range === 'all') return { lines, shown: 'all' }
  // One byte per old line. A split can share the text while either pane
  // changes the visible rows independently.
  const shown = previous?.shown && previous.shown !== 'all'
    ? previous.shown.slice() : new Uint8Array(lines.length)
  shown.fill(1, range.first - 1, range.last)
  return { lines, shown }
}

export function refreshContext(page: DiffPage, result: Comparison, text?: string): DiffContext | undefined {
  if (!page.context || !hasContext(result)) return
  if (page.content.old.id === result.old.id) return page.context
  const previous = page.context
  if (!text || !previous.shown) return

  const lines = originalLines(text)
  if (previous.shown === 'all') return { lines, shown: 'all' }
  // Follow the old side's unchanged lines, independently of hunk numbering.
  const changes = diffArrays(previous.lines, lines, { timeout: 25 })
  const shown = new Uint8Array(lines.length)
  let old = 0, next = 0
  for (const part of changes ?? []) {
    if (!part.added && !part.removed) shown.set(previous.shown.subarray(old, old + part.count), next)
    if (!part.added) old += part.count
    if (!part.removed) next += part.count
  }
  return { lines, shown }
}
