import { diffArrays } from 'diff'

import type { Comparison } from '../api/git'
import type { DiffBookmark, DiffContext, DiffPage, Expansion } from './reader'

function originalLines(text: string) {
  // Preserve CRLF and a missing final newline when inserting context.
  return text.split(/(?<=\n)/)
}

// Exact matches can always be recovered from the old Git object. With -w,
// matched lines may differ, and Git's context contains the new side's bytes.
export function contextSide(diff: Pick<Comparison, 'old' | 'new' | 'ignoreWhitespace'>) {
  return diff.ignoreWhitespace ? diff.new : diff.old
}

export function hasContext(diff: Comparison) {
  return !!diff.whitespaceOnly ||
    (diff.hunks.length > 0 && diff.hunks.reduce((n, hunk) => n + hunk.oldLines, 0) < diff.old.lines)
}

export function expanded(context?: DiffContext) {
  return context?.shown === 'all' || !!context?.shown?.includes(1)
}

// Record runs of expanded source lines, independent of the rendered patch and its gaps.
export function bookmark(page: DiffPage, position = page.position): DiffBookmark {
  const { old, new: next, ignoreWhitespace } = page.content
  const result: DiffBookmark = { old, new: next, ignoreWhitespace: !!ignoreWhitespace }
  if (position) {
    const { editor, ...point } = position
    result.position = point
  }
  const shown = page.context?.shown
  if (shown === 'all') result.shown = shown
  else if (shown) {
    const ranges: [number, number][] = []
    for (let i = shown.indexOf(1); i >= 0;) {
      const end = shown.indexOf(0, i)
      ranges.push([i, end < 0 ? shown.length : end])
      if (end < 0) break
      i = shown.indexOf(1, end)
    }
    if (ranges.length) result.shown = ranges
  }
  return result
}

export function sameSides(a: Pick<Comparison, 'old' | 'new'>, b: Comparison) {
  return (['old', 'new'] as const).every(side => {
    const x = a[side], y = b[side]
    return x.source === y.source && x.path === y.path && x.mode === y.mode && x.id === y.id &&
      (x.source !== 'head' || x.commit === y.commit)
  })
}

function restoreContext(lines: string[], ranges: DiffBookmark['shown']): DiffContext {
  if (!ranges || ranges === 'all') return { lines, shown: ranges }
  const shown = new Uint8Array(lines.length)
  for (const [first, end] of ranges) shown.fill(1, first, end)
  return { lines, shown }
}

// A history visit changes the view within this tab, not the page being refreshed.
export function restoreBookmark(page: DiffPage, saved?: DiffBookmark) {
  if (!saved) return { changed: false }
  const changed = !sameSides(saved, page.content)
  const position = changed && saved.position ? { ...saved.position, side: undefined } : saved.position
  const shown = hasContext(page.content) && (saved.shown === 'all' || contextSide(saved).id === contextSide(page.content).id)
    ? saved.shown : undefined
  page.position = position
  if (page.context) page.context = restoreContext(page.context.lines, shown)
  const missing = shown && !page.context ? { ...saved, position } : undefined
  return { changed, missing }
}

export function fillContext(page: DiffPage, text: string, request: { range: Expansion } | { bookmark: DiffBookmark }) {
  const lines = originalLines(text)
  if ('range' in request) page.context = expand(lines, request.range)
  else {
    page.position = request.bookmark.position
    page.context = restoreContext(lines, request.bookmark.shown)
  }
}

export function expand(lines: string[], range: Expansion, previous?: DiffContext): DiffContext {
  if (range === 'all') return { lines, shown: 'all' }
  // One byte per source line. A split can share the text while either pane
  // changes the visible rows independently.
  const shown = previous?.shown && previous.shown !== 'all'
    ? previous.shown.slice() : new Uint8Array(lines.length)
  shown.fill(1, range.first - 1, range.last)
  return { lines, shown }
}

export function samePatch(a: Comparison, b: Comparison) {
  return a === b || (a.kind === b.kind && a.ignoreWhitespace === b.ignoreWhitespace && sameSides(a, b))
}

// A commit can change where an index entry opens without changing the patch.
export function reusePatch(page: DiffPage, result: Comparison) {
  if (!samePatch(page.content, result)) return false
  if (page.content.old.commit !== result.old.commit) {
    page.content = { ...page.content, old: result.old, version: result.version }
  }
  return true
}

export function refreshDiff(page: DiffPage, result: Comparison, text?: string) {
  if (!reusePatch(page, result)) {
    page.context = refreshContext(page, result, text)
    page.content = result
    // An inactive tab has no mounted editor to map its selection. Its source
    // coordinates still locate nearby lines, but the editor offsets are stale.
    if (page.position) page.position = { ...page.position, editor: undefined, side: undefined }
  }
  page.changed = false
  page.refreshError = undefined
}

function refreshContext(page: DiffPage, result: Comparison, text?: string): DiffContext | undefined {
  const previous = page.context
  if (!previous || (!result.hunks.length && !result.whitespaceOnly)) return
  if (contextSide(page.content).id === contextSide(result).id) return previous
  if (previous.shown === 'all' && !hasContext(result)) {
    // Keep "expand entire file" across a switch through a patch with no
    // gaps. That patch already contains every line of the context source.
    const skip = result.ignoreWhitespace ? '-' : '+'
    const lines = result.hunks.flatMap(h => h.lines.filter(line => line[0] !== skip).map(line => line.slice(1)))
    return { lines, shown: 'all' }
  }
  if (!text || !previous.shown) return

  const lines = originalLines(text)
  if (previous.shown === 'all') return { lines, shown: 'all' }
  // Follow the context source's unchanged lines, independently of hunk numbering.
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
