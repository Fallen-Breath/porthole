<script setup lang="ts">
import { ChevronDown, ChevronRight } from '@lucide/vue'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/vue-virtual'
import { computed, nextTick, ref, useId, useTemplateRef, watch, type ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ContentLine } from '../api/contentSearch'
import type { FileCandidate, SearchHighlight } from '../api/search'
import { displayPath } from '../files/directory'
import { fileIcon } from '../files/display'
import { compactDensity } from '../preferences'
import type { ContentResults, SearchSelection } from './search'

const props = defineProps<{ files?: FileCandidate[]; content?: ContentResults }>()
const emit = defineEmits<{ open: [path: string, hit?: ContentLine] }>()
const selected = defineModel<SearchSelection>()
const { t } = useI18n()
const id = useId()
const viewport = useTemplateRef('viewport')
const collapsed = ref(new Set<string>())

interface Row {
  key: string
  path: string
  highlights?: SearchHighlight[]
  count?: number
  hit?: ContentLine
}

const rows = computed(() => {
  const items: Row[] = []
  if (props.content) {
    for (const { path, lines } of props.content.files.values()) {
      items.push({ key: path, path, count: lines.length })
      if (!collapsed.value.has(path)) {
        for (const hit of lines) items.push({ key: hit.line + '\0' + path, path, hit })
      }
    }
  } else {
    for (const file of props.files!) items.push({ key: file.path, ...file })
  }
  return items
})
const active = computed(() => {
  const item = selected.value
  return item ? rows.value.findIndex(row => row.path === item.path && row.hit?.line === item.line) : -1
})

// Path verification can release A, B, then more of A. Anchor the visible line
// before the virtualizer replaces its measurements, but leave tail appends alone.
watch(() => props.content, async () => {
  const top = viewport.value?.scrollTop
  if (!top) return
  const first = list.value.getVirtualItemForOffset(top)
  if (!first || rows.value[first.index]?.key === first.key) return
  const index = rows.value.findIndex(row => row.key === first.key)
  if (index < 0) return
  await nextTick()
  list.value.scrollToIndex(index, { align: 'start' })
})

const list = useVirtualizer(computed(() => {
  const items = rows.value
  const index = active.value
  const compact = compactDensity.value
  return {
    count: items.length,
    getScrollElement: () => viewport.value,
    getItemKey: (i: number) => items[i]!.key,
    estimateSize: (i: number) => items[i]!.hit ? (compact ? 30 : 44)
      : props.content ? (compact ? 36 : 44) : (compact ? 54 : 64),
    overscan: 5,
    rangeExtractor(range: Range) {
      const indices = defaultRangeExtractor(range)
      if (index >= 0 && !indices.includes(index)) indices.push(index)
      return indices
    },
  }
}))
const visible = computed(() => list.value.getVirtualItems().map(slot => ({ slot, row: rows.value[slot.index]! })))

function measure(element: Element | ComponentPublicInstance | null) {
  list.value.measureElement(element as HTMLElement | null)
}

watch(compactDensity, () => list.value.measure())
watch(() => props.files, () => list.value.scrollToOffset(0), { flush: 'post' })

function fragments(text: string, highlights: SearchHighlight[]) {
  const parts = []
  let offset = 0
  for (const { start, end } of highlights) {
    if (start > offset) parts.push({ text: text.slice(offset, start) })
    parts.push({ text: text.slice(start, end), mark: true })
    offset = end
  }
  if (offset < text.length) parts.push({ text: text.slice(offset) })
  return parts
}

function pathParts({ path, highlights }: Row) {
  const slash = path.lastIndexOf('/')
  function part(start: number, end: number) {
    const text = path.slice(start, end)
    if (!highlights) return [{ text: displayPath(text), mark: false }]
    const spans = highlights.filter(h => h.start < end && h.end > start)
      .map(h => ({ start: Math.max(h.start, start) - start, end: Math.min(h.end, end) - start }))
    const parts = fragments(text, spans)
    if (displayPath(text) === text) return parts
    // Split at the original offsets before escaping control characters for display.
    for (const piece of parts) piece.text = JSON.stringify(piece.text).slice(1, -1)
    return [{ text: '"', mark: false }, ...parts, { text: '"', mark: false }]
  }
  const name = part(slash + 1, path.length)
  return slash < 0 ? [name] : [name, part(0, slash)]
}

function choose(row: Row) {
  selected.value = { path: row.path, line: row.hit?.line }
  // The parent must commit the selection before keyboard focus initializes it.
  nextTick(() => viewport.value?.focus({ preventScroll: true }))
  if (row.count !== undefined) {
    if (!collapsed.value.delete(row.path)) collapsed.value.add(row.path)
  } else emit('open', row.path, row.hit)
}

function move(index: number) {
  const row = rows.value[index]
  if (!row) return
  selected.value = { path: row.path, line: row.hit?.line }
  nextTick(() => list.value.scrollToIndex(index))
}

function focus() {
  viewport.value?.focus({ preventScroll: true })
  if (active.value >= 0) list.value.scrollToIndex(active.value)
}

function keydown(event: KeyboardEvent) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const index = active.value
  const row = rows.value[index]
  switch (event.key) {
    case 'ArrowDown': move(Math.min(index + 1, rows.value.length - 1)); break
    case 'ArrowUp': move(Math.max(index - 1, 0)); break
    case 'Home': move(0); break
    case 'End': move(rows.value.length - 1); break
    case 'ArrowLeft':
      if (row?.hit) move(rows.value.findIndex(item => item.key === row.path))
      else if (row?.count && !collapsed.value.has(row.path)) choose(row)
      break
    case 'ArrowRight':
      if (row?.count) {
        if (collapsed.value.has(row.path)) choose(row)
        else move(index + 1)
      }
      break
    case 'Enter':
    case ' ':
      if (row) choose(row)
      break
    default: return
  }
  event.preventDefault()
}

defineExpose({ focus })
</script>

<template>
  <div ref="viewport" class="results" role="tree" tabindex="0" :aria-label="t('search.results')"
       :aria-activedescendant="active >= 0 ? id + '-' + active : undefined"
       @focus.self="active < 0 && move(0)" @keydown.self="keydown">
    <div :style="{ height: list.getTotalSize() + 'px' }">
      <button v-for="{ slot, row } in visible" :id="id + '-' + slot.index" :key="row.key" :ref="measure"
              :data-index="slot.index" :style="{ transform: 'translateY(' + slot.start + 'px)' }"
              role="treeitem" :aria-level="row.hit ? 2 : 1" tabindex="-1"
              :aria-selected="active === slot.index" :aria-expanded="row.count ? !collapsed.has(row.path) : undefined"
              :class="row.hit ? 'hit' : row.count ? 'group' : 'candidate'" @click="choose(row)">
        <template v-if="row.hit">
          <span class="number">{{ row.hit.line }}</span>
          <code>
            <span v-if="row.hit.previewColumn > 1">…</span>
            <template v-for="(part, i) in fragments(row.hit.preview, row.hit.highlights)" :key="i">
              <mark v-if="part.mark">{{ part.text }}</mark>
              <template v-else>{{ part.text }}</template>
            </template>
            <span v-if="row.hit.clippedEnd">…</span>
          </code>
        </template>
        <template v-else>
          <component :is="collapsed.has(row.path) ? ChevronRight : ChevronDown" v-if="row.count" :size="15" />
          <component :is="fileIcon(row.path)" :size="row.count ? 17 : 18" />
          <span class="path" :title="displayPath(row.path)">
            <bdi v-for="(parts, line) in pathParts(row)" :key="line" :class="{ folder: line === 1 }">
              <template v-for="(part, i) in parts" :key="i">
                <mark v-if="part.mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template>
              </template>
            </bdi>
          </span>
          <span v-if="row.count" class="count">{{ row.count }}</span>
        </template>
      </button>
    </div>
  </div>
</template>

<style scoped>
.results {
  position: absolute;
  inset: 0;
  overflow: auto;
  overflow-anchor: none;
  padding: 3px 0 12px;
  outline: none;
}

.results > div { position: relative; }

button {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  display: flex;
  align-items: center;
  text-align: left;
  gap: 7px;
  overflow-wrap: anywhere;
}

button svg { color: var(--subtle); flex: none; }

@media (hover: hover) {
  button:hover { background: var(--soft); }
}

button[aria-selected="true"] { background: var(--selected); }
.results:focus-visible [aria-selected="true"] { outline: 2px solid var(--accent); outline-offset: -2px; }

.path {
  display: flex;
  flex: 1;
  min-width: 0;
  font-size: 15px;
  font-weight: 530;
  white-space: pre-wrap;
}

.folder, .count {
  color: var(--muted);
  font-size: 12px;
  font-weight: 400;
}

.candidate { padding: 9px 16px; min-height: 58px; gap: 12px; }
.candidate .path { flex-direction: column; gap: 1px; }
.candidate .folder { font-size: 13px; }
.candidate mark { background: transparent; color: var(--accent); font-weight: 650; }
.group { padding: 5px 15px 5px 10px; min-height: 44px; }
.group .path { align-items: baseline; flex-wrap: wrap; gap: 0 8px; font-weight: 600; font-size: 14px; }
.count { font-variant-numeric: tabular-nums; font-weight: 600; }

.hit {
  align-items: baseline;
  gap: 12px;
  min-height: 44px;
  padding: 9px 14px 9px 0;
  font: 13px/20px ui-monospace, monospace;
}

.number {
  min-width: 51px;
  padding-left: 10px;
  text-align: right;
  font-size: 12px;
  color: var(--subtle);
}

code { min-width: 0; white-space: pre-wrap; font: inherit; tab-size: 4; }
code span { color: var(--muted); }
mark { background: light-dark(#ffe3a6, #76571a); color: var(--ink); border-radius: 2px; }
mark:empty { border-left: 2px solid var(--warning); }

[data-density="compact"] .group { min-height: 36px; }
[data-density="compact"] .hit { min-height: 30px; padding-block: 5px; line-height: 19px; }
[data-density="compact"] .candidate { padding-block: 7px; min-height: 42px; gap: 10px; }
[data-density="compact"] .candidate .path { font-size: 14px; }
[data-density="compact"] .candidate .folder { font-size: 12px; }
</style>
