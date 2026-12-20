<script setup lang="ts">
import { standardKeymap } from '@codemirror/commands'
import { Compartment } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { ArrowRight, FileDiff } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Repository } from '../api/git'
import { useNotices } from '../notices'
import { diffDocument, diffPath, sideMode, sideSource } from './diff'
import { editorSnapshot, readOnly, snapshotScroll } from './editor'
import { diffWrap, type DiffPage } from './reader'
import { detectLanguage, highlighting } from './syntax'
import './editor.css'

const props = defineProps<{
  page: DiffPage
  access?: Repository['access']
}>()
const { t, locale } = useI18n()
const notices = useNotices()
const host = useTemplateRef('host')
const diff = computed(() => props.page.content)
const renamed = computed(() => diff.value.old.path !== diff.value.new.path)
const modeChanged = computed(() => diff.value.old.mode !== diff.value.new.mode)
const hasPatch = computed(() => !!diff.value.hunks.length)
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
const labels = new Compartment()
const wrapping = new Compartment()
const language = new Compartment()

function translations() {
  return [
    EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': t('git.changes') }),
    patch.notes(count => t('git.diff.hidden', count), t('git.diff.noNewline')),
  ]
}

function snapshot() {
  if (view) return editorSnapshot(view)
}

defineExpose({ snapshot })

async function open() {
  view?.destroy()
  view = undefined
  const parent = host.value
  if (!parent) return
  const { page } = props
  const initial = page.position
  page.position = undefined
  patch = diffDocument(page.content)
  if (patch.limitedTabs) notices.show('tabs', { message: 'reader.narrowTabs' })
  const syntax = detectLanguage(page.path, patch.doc.line(1).text)
  const editor: EditorView = new EditorView({
    parent, doc: patch.doc,
    selection: initial?.selection,
    scrollTo: initial && snapshotScroll(initial, diffWrap.value ? parent.clientWidth : 0),
    extensions: [
      readOnly(() => editor),
      keymap.of(standardKeymap),
      labels.of(translations()),
      wrapping.of(diffWrap.value ? EditorView.lineWrapping : []),
      patch.extensions,
      highlighting,
      language.of(syntax?.support?.language ?? []),
    ],
  })
  view = editor
  if (!syntax || syntax.support) return
  try {
    const support = await syntax.load()
    if (view === editor) editor.dispatch({ effects: language.reconfigure(support.language) })
  } catch {
    if (view === editor) notices.show('syntax', { message: 'reader.error.syntax' })
  }
}

onMounted(open)
watch(() => props.page, open, { flush: 'post' })
watch(diffWrap, wrap => {
  view?.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) })
})
watch(locale, () => {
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
  <header class="comparison">
    <span class="diff-scope">{{ t('git.' + page.scope) }}</span>
    <span>{{ t(sideSource(diff.old)) }}</span>
    <ArrowRight :size="14" />
    <span>{{ t(sideSource(diff.new)) }}</span>
    <span v-if="hasPatch" class="counts">
      <span class="git-mark" data-kind="A">+{{ diff.added }}</span>
      <span class="git-mark" data-kind="D">−{{ diff.deleted }}</span>
    </span>
  </header>
  <p v-if="access !== 'trusted'" class="access" role="status">
    {{ t(access === 'untrusted' ? 'git.error.untrusted' : 'git.error.metadata') }}
  </p>
  <div v-if="hasPatch" ref="host" class="code-editor diff-editor" :style="{ '--number-width': digits + 'ch' }" />
  <div v-else class="summary">
    <div class="m-auto">
      <FileDiff class="mx-auto mb-2 text-(--subtle)" :size="34" :stroke-width="1.5" />
      <p>{{ summary }}</p>
      <bdi v-if="renamed">{{ diffPath(diff) }}</bdi>
      <code v-if="diff.kind === 'submodule'">{{ diff.old.id?.slice(0, 8) || '–' }} → {{ diff.new.id?.slice(0, 8) || '–' }}</code>
    </div>
  </div>
</template>

<style scoped>
.comparison, .counts {
  display: flex;
  align-items: center;
  gap: 8px;
}

.comparison {
  gap: 6px;
  flex: none;
  flex-wrap: wrap;
  min-height: 34px;
  padding: 5px 14px;
  background: var(--page);
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  font-weight: 550;
}
.comparison svg { color: var(--muted); }
.counts { margin-left: auto; font-variant-numeric: tabular-nums; }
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

.diff-editor :deep(.diff-numbers) {
  display: grid;
  grid-template-columns: repeat(2, var(--number-width)) 12px;
  gap: 8px;
  padding: 0 0 0 8px;
  font-size: 12px;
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

.diff-editor :deep(.diff-gap) {
  font: 12px/26px system-ui, sans-serif;
  background: var(--soft);
  color: var(--muted);
  padding-inline: 9px;
  user-select: none;
  -webkit-user-select: none;
}

.diff-editor :deep(.diff-ending) {
  font: 12px/1.25 system-ui, sans-serif;
  margin-left: 10px;
  color: var(--muted);
  user-select: none;
  -webkit-user-select: none;
}
</style>
