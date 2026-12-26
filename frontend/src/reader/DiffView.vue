<script setup lang="ts">
import { standardKeymap } from '@codemirror/commands'
import { Compartment } from '@codemirror/state'
import { Decoration, EditorView, keymap } from '@codemirror/view'
import { ArrowDown, ArrowRight, ArrowUp, FileDiff } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DiffSide, Repository } from '../api/git'
import FileActionPanel from '../files/FileActionPanel.vue'
import { isTouch } from '../files/display'
import { useNotices } from '../notices'
import DiffSources from './DiffSources.vue'
import { expand, hasContext, samePatch } from './context'
import { contextChanges, diffDocument, diffPath } from './diff'
import { editorSnapshot, readOnly, restoreHorizontal, snapshotScroll, updateDocument } from './editor'
import {
  diffWrap, showLineNumbers, sideMode, sideSource, type DiffPage, type DiffPoint, type Expansion, type SourceChoice,
} from './reader'
import { detectLanguage } from './syntax'
import { useCodeTheme } from './theme'
import { editorFont, useEditorFont } from './typography'

const props = defineProps<{
  tabId: symbol
  page: DiffPage
  access?: Repository['access']
  refreshing: boolean
}>()
const emit = defineEmits<{ expand: [range: Expansion]; open: [choice: SourceChoice] }>()
const { t, locale } = useI18n()
const notices = useNotices()
const host = useTemplateRef('host')
const diff = computed(() => props.page.content)
const renamed = computed(() => diff.value.old.path !== diff.value.new.path)
const modeChanged = computed(() => diff.value.old.mode !== diff.value.new.mode)
const hasPatch = computed(() => !!diff.value.hunks.length)
const worktreeLink = computed(() => diff.value.new.source === 'worktree' && diff.value.new.mode === '120000')
const digits = computed(() => String(Math.max(diff.value.old.lines, diff.value.new.lines, 10)).length)
const summary = computed(() => {
  const { kind, old, new: next } = diff.value
  if (kind !== 'text') return t('git.diff.' + kind)
  if (!old.mode || !next.mode) return t(old.mode ? 'git.diff.emptyDeleted' : 'git.diff.emptyAdded')
  if (renamed.value) return t('git.kind.R')
  if (modeChanged.value) return t(sideMode(old)) + ' → ' + t(sideMode(next))
  return t('git.diff.identical')
})

let view: EditorView | undefined
let patch: ReturnType<typeof diffDocument>
let syntax: ReturnType<typeof detectLanguage>
const theme = useCodeTheme(() => view)
const font = useEditorFont(() => view)
const labels = new Compartment()
const wrapping = new Compartment()
const language = new Compartment()
const destination = new Compartment()
const content = new Compartment()
const expandable = computed(() => hasContext(diff.value) && !props.refreshing)
const full = ref(false)
type Row = typeof patch.rows[number]
const menu = shallowRef<{ row: Row; side: SourceChoice['side']; anchor?: DOMRect }>()
let selectedSide: SourceChoice['side'] | undefined
let interaction: 'jump' | 'read' | undefined

function submoduleSide(side: DiffSide) {
  if (!side.mode) return '–'
  return side.mode === '160000' ? side.id?.slice(0, 8) : t(sideMode(side))
}

function choose(row: Row, event?: MouseEvent) {
  if (props.access !== 'trusted' || (!row.old && worktreeLink.value)) return false
  const cell = (event?.target as Element | undefined)?.closest('.diff-numbers')
  if (event && !cell) return false
  const old = event ? event.target === cell?.firstElementChild : selectedSide === 'old'
  const side = !row.next || (row.old && old) ? 'old' : 'new'
  const anchor = event && !isTouch(event) ? cell?.getBoundingClientRect() : undefined
  menu.value = { row, side, anchor }
  return true
}

function chooseAtCursor(editor: EditorView) {
  const { state } = editor
  const row = patch.rows[state.doc.lineAt(state.selection.main.head).number - 1]
  return !!row && choose(row)
}

function openSource(choice: SourceChoice) {
  const row = menu.value!.row
  menu.value = undefined
  selectedSide = choice.side
  view?.dispatch({ selection: { anchor: row.from }, effects: destination.reconfigure(mark(row.from)) })
  emit('open', choice)
}

function mark(from: number) {
  const line = Decoration.line({ class: 'diff-target' }).range(from)
  return EditorView.decorations.of(Decoration.set([line]))
}

function show(range: Expansion) {
  if (props.access !== 'trusted') return
  interaction = undefined
  const { page } = props
  if (page.context) page.context = expand(page.context.lines, range, page.context)
  else emit('expand', range)
}

function collapse() {
  interaction = undefined
  const { page } = props
  if (page.context) page.context = { lines: page.context.lines }
}

function jump(direction: number) {
  if (!view) return
  interaction = 'jump'
  const { hunks } = patch
  const { head } = view.state.selection.main
  const { top, bottom, left } = view.scrollDOM.getBoundingClientRect()
  const caret = view.coordsAtPos(head)
  // After a manual scroll start from the visible text. Repeated jumps use
  // the cursor, even if the whole file fits on screen.
  const anchor = caret && caret.bottom > top && caret.top < bottom
    ? head : view.posAtCoords({ x: left, y: (top + bottom) / 2 }, false)
  // A revealed gap lies between two hunks and belongs to neither one.
  const boundary = direction > 0 ? 'from' : 'to'
  let i = 0
  while (i < hunks.length && hunks[i]![boundary] <= anchor) i++
  const target = direction > 0 ? (hunks[i] ?? hunks[0]!).change : hunks.at(i - 1)!.change
  selectedSide = undefined
  view.dispatch({
    selection: { anchor: target },
    effects: [
      destination.reconfigure(mark(target)),
      EditorView.scrollIntoView(target, { y: 'center' }),
    ],
  })
}

function translations() {
  return [
    EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': t('git.changes') }),
    patch.notes({
      expand: count => t('git.diff.expand', count),
      above: t('git.diff.above'), below: t('git.diff.below'),
      disabled: props.access !== 'trusted' || props.refreshing, show,
    }, t('git.diff.noNewline')),
  ]
}

function snapshot() {
  if (!view) return
  const editor = editorSnapshot(view)
  const point = (offset: number) => {
    const line = patch.doc.lineAt(offset)
    // A terminal newline adds an empty editor line without a Git line number.
    const row = patch.rows[line.number - 1] ?? patch.rows.at(-1)!
    return { old: row.old, next: row.next, column: Math.min(offset - row.from, row.text.length) }
  }
  return {
    editor, side: selectedSide, cursor: point(editor.selection.main.head),
    top: point(editor.firstVisible), left: view.scrollDOM.scrollLeft,
  }
}

function offset(point: DiffPoint) {
  const key = point.old ? 'old' : 'next'
  const row = patch.rows.find(row => row[key] >= point[key]) ?? patch.rows.at(-1)!
  return row.from + Math.min(row.text.length, point.column)
}

defineExpose({ tabId: props.tabId, page: computed(() => props.page), snapshot, expandable, full, show, collapse })

function open(refresh = false) {
  menu.value = undefined
  const parent = host.value
  if (!parent) {
    view?.destroy()
    view = undefined
    return
  }
  const { page } = props
  const initial = page.position
  interaction = undefined
  page.position = undefined
  patch = diffDocument(page.content, page.context, choose)
  selectedSide = initial?.side
  full.value = !patch.gaps.length
  if (patch.limitedTabs) notices.show('tabs', { message: 'reader.narrowTabs' })
  const previous = syntax
  syntax = detectLanguage(page.path, patch.doc.line(1).text)
  if (refresh && view) {
    const effects = [content.reconfigure(patch.extensions), labels.reconfigure(translations()), destination.reconfigure([])]
    if (syntax !== previous) effects.push(language.reconfigure(syntax?.support?.language ?? []))
    updateDocument(view, patch.doc, effects)
    if (syntax !== previous) void loadSyntax(view, syntax)
    return
  }
  const cursor = initial && offset(initial.cursor)
  const selection = initial?.editor?.selection ?? (cursor === undefined ? undefined : { anchor: cursor })
  const scrollTo = initial?.editor ? snapshotScroll(initial.editor, diffWrap.value ? parent.clientWidth : 0, editorFont.value)
    : initial && EditorView.scrollIntoView(offset(initial.top), { y: 'start', yMargin: 0 })
  view?.destroy()
  const editor: EditorView = new EditorView({
    parent, doc: patch.doc, selection, scrollTo,
    extensions: [
      readOnly(() => editor),
      EditorView.updateListener.of(update => {
        if (update.selectionSet && update.transactions.some(tr => tr.isUserEvent('select'))) selectedSide = undefined
      }),
      keymap.of([{ key: 'F4', run: chooseAtCursor }, { key: 'Enter', run: chooseAtCursor }, ...standardKeymap]),
      labels.of(translations()),
      destination.of(initial?.side ? mark(patch.doc.lineAt(cursor!).from) : []),
      wrapping.of(diffWrap.value ? EditorView.lineWrapping : []),
      content.of(patch.extensions),
      font(),
      theme(),
      language.of(syntax?.support?.language ?? []),
    ],
  })
  view = editor
  if (initial?.left) restoreHorizontal(editor, editor.state.selection.main.head, initial.left)
  void loadSyntax(editor, syntax)
}

async function loadSyntax(editor: EditorView, mode: typeof syntax) {
  if (!mode || mode.support) return
  try {
    const support = await mode.load()
    if (view === editor && mode === syntax) editor.dispatch({ effects: language.reconfigure(support.language) })
  } catch {
    if (view === editor && mode === syntax) notices.show('syntax', { message: 'reader.error.syntax' })
  }
}

onMounted(() => open())
const display = [() => props.page, diff, () => props.page.context, () => props.page.position] as const
watch(display, ([page, result, context, position], [previous, old, before]) => {
  if (page !== previous) return open()
  if (!samePatch(result, old)) return open(true)
  // A bookmark may point inside a gap. New input while loading the missing
  // lines takes priority over both the bookmark and the original viewport.
  const filling = !before && context
  if (view && position && !(filling && interaction)) return open()
  if (!view || context === before) return
  const cursor = view.state.selection.main
  const jumped = interaction === 'jump'
  const readingAt = jumped || (interaction && !cursor.empty) ? cursor.head : undefined
  interaction = undefined
  page.position = undefined
  selectedSide = undefined
  menu.value = undefined
  const next = diffDocument(result, context, choose)
  const changes = contextChanges(patch, next)
  let scroll: ReturnType<typeof EditorView.scrollIntoView> | undefined
  const shown = context?.shown
  if (shown) {
    // Anchor the text after an upward insertion. When revealing all gaps,
    // keep the first visible source line, even if it used to start at zero.
    const anchor = readingAt ?? (shown === 'all' ? editorSnapshot(view).firstVisible :
      patch.gaps.find(gap => shown[gap.last - 1] && !shown[gap.first - 1])?.from)
    const at = anchor !== undefined && view.coordsAtPos(anchor)
    const box = view.scrollDOM.getBoundingClientRect()
    if (anchor !== undefined && at && at.bottom > box.top && at.top < box.bottom) {
      scroll = EditorView.scrollIntoView(changes.mapPos(anchor, 1), { y: 'start', yMargin: at.top - box.top })
    }
  }
  scroll ??= view.scrollSnapshot().map(changes)
  patch = next
  full.value = !patch.gaps.length
  const selection = view.state.selection.map(changes, 1)
  view.dispatch({
    changes, selection,
    effects: [
      content.reconfigure(patch.extensions), labels.reconfigure(translations()),
      destination.reconfigure(jumped ? mark(selection.main.head) : []),
    ],
  })
  if (scroll) view.dispatch({ effects: scroll })
}, { flush: 'post' })
watch(diffWrap, wrap => {
  view?.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) })
})
watch([locale, () => props.access, () => props.refreshing], () => {
  menu.value = undefined
  if (!view) return
  const scroll = view.scrollSnapshot()
  view.dispatch({ effects: labels.reconfigure(translations()) })
  view.dispatch({ effects: scroll })
})
onBeforeUnmount(() => {
  props.page.position = snapshot()
  view?.destroy()
  view = undefined
})
</script>

<template>
  <header class="comparison density-aware">
    <div class="details">
      <span class="diff-scope">{{ t('git.' + page.scope) }}</span>
      <span>{{ t(sideSource(diff.old)) }}</span>
      <ArrowRight :size="14" />
      <span>{{ t(sideSource(diff.new)) }}</span>
      <span v-if="hasPatch" class="counts">
        <span class="git-mark" data-kind="A">+{{ diff.added }}</span>
        <span class="git-mark" data-kind="D">−{{ diff.deleted }}</span>
      </span>
    </div>
    <div v-if="diff.hunks.length > 1" class="hunk-navigation">
      <button class="toolbar-button" :title="t('git.diff.previousHunk')" :aria-label="t('git.diff.previousHunk')"
              @click="jump(-1)"><ArrowUp :size="17" /></button>
      <button class="toolbar-button" :title="t('git.diff.nextHunk')" :aria-label="t('git.diff.nextHunk')"
              @click="jump(1)"><ArrowDown :size="17" /></button>
    </div>
  </header>
  <p v-if="access && access !== 'trusted'" class="access" role="status">
    {{ t(access === 'untrusted' ? 'git.error.untrusted' : 'git.error.metadata') }}
  </p>
  <FileActionPanel v-if="menu" :name="page.path.split('/').at(-1)!" :anchor="menu.anchor" @close="menu = undefined">
    <DiffSources :diff="diff" :row="menu.row" :side="menu.side" @open="openSource" />
  </FileActionPanel>
  <div v-if="hasPatch" ref="host" class="code-editor diff-editor"
       @pointerdown="interaction = 'read'" @wheel.passive="interaction = 'read'" @keydown="interaction = 'read'"
       :class="{ trusted: access === 'trusted', 'worktree-link': worktreeLink, 'hide-line-numbers': !showLineNumbers }"
       :style="{ '--number-width': digits + 'ch' }" />
  <div v-else class="summary">
    <div class="m-auto">
      <FileDiff class="mx-auto mb-2 text-(--subtle)" :size="34" :stroke-width="1.5" />
      <p>{{ summary }}</p>
      <bdi v-if="renamed">{{ diffPath(diff) }}</bdi>
      <code v-if="diff.kind === 'submodule'">{{ submoduleSide(diff.old) }} → {{ submoduleSide(diff.new) }}</code>
    </div>
  </div>
</template>

<style scoped>
.comparison, .details, .counts {
  display: flex;
  align-items: center;
  gap: 8px;
}

.comparison {
  gap: 4px;
  flex: none;
  min-height: 34px;
  padding: 5px 14px;
  background: var(--page);
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  font-weight: 550;
}
.comparison svg { color: var(--muted); }
.details { flex: 1; flex-wrap: wrap; gap: 2px 5px; }
.counts { margin-left: auto; font-variant-numeric: tabular-nums; }
.hunk-navigation { display: flex; margin: -5px -10px -5px 0; }
.diff-editor :deep(.diff-target) { box-shadow: inset 3px 0 var(--accent); }
.access { padding: 5px 14px; font-size: 13px; color: var(--warning); }
.summary {
  flex: 1;
  display: flex;
  overflow: auto;
  padding: 12px;
  font-size: 15px;
  text-align: center;
  overflow-wrap: anywhere;
}
.summary bdi, .summary code {
  display: block;
  margin-top: 6px;
  font-size: 13px;
  color: var(--muted);
}

.diff-editor :deep(.added) {
  --change: light-dark(#0e904a, #58dc99);
  --marker: light-dark(#186b42, #8ce6b3);
}

.diff-editor :deep(.removed) {
  --change: light-dark(#de233d, #ff657c);
  --marker: var(--error);
}

.diff-editor :deep(.cm-line:is(.added, .removed)) {
  background-color: color-mix(in srgb, var(--change) 12%, transparent);
}

.diff-editor :deep(.diff-highlight) {
  border-radius: 2px;
  background-color: color-mix(in srgb, var(--change) 25%, transparent);
}

.diff-editor :deep(.diff-highlight),
.diff-editor :deep(.diff-highlight *) {
  color: var(--ink);
}

.diff-editor {
  --gutter-width: calc(2 * var(--number-width) + 3 * 8px + 12px);
}

.diff-editor :deep(.diff-numbers) {
  display: grid;
  width: var(--gutter-width);
  grid-template-columns: 1fr 1fr 12px;
  gap: 8px;
  padding: 0 0 0 8px;
  font-size: 12px;
  line-height: 1lh;
  height: 100%;
  text-align: right;
}

.diff-editor :deep(.diff-numbers:is(.added, .removed)) {
  color: var(--marker);
  background-color: color-mix(in srgb, var(--change) 18%, transparent);
}

.diff-editor :deep(.diff-numbers span:last-child) {
  text-align: center;
  font-weight: 700;
}

.diff-editor.hide-line-numbers { --gutter-width: 28px; }

.diff-editor.hide-line-numbers :deep(.diff-numbers) {
  grid-template-columns: 1fr;
  padding: 0;
}

.diff-editor.hide-line-numbers :deep(.diff-numbers span:not(:last-child)) { display: none; }

.trusted :deep(.diff-numbers:not(.worktree-link .added)) { cursor: pointer; }
@media (hover: hover) {
  .trusted :deep(.diff-numbers:not(.worktree-link .added):hover) {
    color: var(--accent);
    background-color: var(--selected);
  }
}

/* CodeMirror hides its gutter from screen readers. Keep the buttons together
   in the document and extend the row over the sticky gutter (z-index 200). */
.diff-editor :deep(.diff-gap) {
  position: relative;
  z-index: 201;
  margin-left: calc(-1 * var(--gutter-width));
  font-size: 12px;
  background: var(--soft);
  user-select: none;
  -webkit-user-select: none;
}

.diff-editor :deep(.diff-gap > *) {
  position: sticky;
  left: 0;
  display: flex;
  gap: 4px;
  width: max-content;
}

.diff-editor :deep(.diff-gap-arrows) {
  display: flex;
  justify-content: center;
  width: max(76px, var(--gutter-width));
}

.diff-editor :deep(.diff-gap button) {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  border-radius: 6px;
  color: var(--muted);
}

.diff-editor :deep(.diff-gap-label) {
  padding: 0 8px;
  color: var(--accent);
  font: 12px/1.3 system-ui, sans-serif;
  white-space: nowrap;
}

.diff-editor :deep(.diff-gap-arrows button) { flex: 1; }

@media (hover: hover) {
  .diff-editor :deep(.diff-gap button:enabled:hover) { background: var(--selected); }
}

.diff-editor :deep(.diff-ending) {
  font: 12px/1.25 system-ui, sans-serif;
  margin-left: 10px;
  color: var(--muted);
  user-select: none;
  -webkit-user-select: none;
}
</style>
