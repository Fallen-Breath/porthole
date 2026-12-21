<script lang="ts">
import { preference } from '../preferences'

const view = preference('porthole.changes.view', ['tree', 'list'] as const, 'tree')
</script>

<script setup lang="ts">
import { FoldVertical, List, ListFilter, ListTree, X } from '@lucide/vue'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/vue-virtual'
import { computed, nextTick, ref, useId, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Repository } from '../api/git'
import { displayPath } from '../files/directory'
import { compactDensity } from '../preferences'
import ChangeEntry from './ChangeEntry.vue'
import {
  changeRows, comparisons, diffScope, newReview, type ChangeRow, type ChangeTarget, type ListSnapshot, type ReviewOrder,
} from './changeRows'
import type { WorkspaceStatus } from './status'

const props = defineProps<{
  repository: Repository
  folder: string
  status?: WorkspaceStatus
  clean: boolean
  loading: boolean
  initial?: ListSnapshot
}>()
const emit = defineEmits<{ open: [repository: Repository, target: ChangeTarget] }>()
const { t } = useI18n()
const switchViewLabel = computed(() => t(view.value === 'tree' ? 'git.showList' : 'git.showTree'))
const initial = props.initial
const grouped = ref(initial?.grouped ?? true)
const query = ref(initial?.query ?? '')
const filtering = ref(!!query.value)
const local = ref(initial?.local ?? false)
const subfolder = computed(() => {
  const root = props.repository.root
  const prefix = root === '/' ? '/' : root + '/'
  return props.folder.startsWith(prefix) ? props.folder.slice(prefix.length) : ''
})
const prefix = computed(() => local.value && subfolder.value ? subfolder.value + '/' : '')
const filtered = computed(() => !!(query.value || prefix.value))
const collapsed = ref(new Set(initial?.collapsed))
const model = computed(() => props.status
  ? changeRows(props.status, grouped.value, query.value, prefix.value, collapsed.value, view.value)
  : { rows: [], count: 0 })
const rows = computed(() => model.value.rows)
const cursor = ref(initial?.cursor ?? '')
const active = computed(() => cursor.value ? rows.value.findIndex(row => row.key === cursor.value) : -1)
const id = useId()
const viewport = useTemplateRef('viewport')
const intro = useTemplateRef('intro')
const tools = useTemplateRef('tools')
const input = useTemplateRef('input')
const tree = useTemplateRef('tree')
const margin = ref(0)
const sticky = ref(0)
const rowHeight = computed(() => compactDensity.value ? 36 : 48)

let offset = initial?.offset ?? 0
defineExpose({
  snapshot(): ListSnapshot {
    return {
      grouped: grouped.value, query: query.value, local: local.value,
      collapsed: [...collapsed.value], cursor: cursor.value, offset: offset || viewport.value?.scrollTop || 0,
    }
  },
})

// The repository details and the tree share one scroll area, including on short screens.
watchPostEffect(cleanup => {
  const header = intro.value!
  const bar = tools.value
  const observer = new ResizeObserver(() => {
    margin.value = header.offsetTop + header.offsetHeight + (bar?.offsetHeight ?? 0)
    sticky.value = bar && getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0
  })
  observer.observe(header)
  if (bar) observer.observe(bar)
  observer.observe(viewport.value!)
  cleanup(() => observer.disconnect())
})

const list = useVirtualizer(computed(() => {
  const index = active.value
  const height = rowHeight.value
  return {
    count: rows.value.length,
    getScrollElement: () => viewport.value,
    estimateSize: () => height,
    scrollMargin: margin.value,
    scrollPaddingStart: sticky.value,
    overscan: 4,
    rangeExtractor(range: Range) {
      const indices = defaultRangeExtractor(range)
      if (index >= 0 && !indices.includes(index)) indices.push(index)
      return indices
    },
  }
}))
const visible = computed(() => list.value.getVirtualItems().map(slot => ({
  slot, row: rows.value[slot.index]!,
})))

watch(rowHeight, () => list.value.measure())
watch(() => props.status?.updated, updated => {
  if (updated && offset && viewport.value) {
    viewport.value.scrollTop = offset
    offset = 0
  }
}, { flush: 'post' })
watch([query, prefix, grouped, view], resetPosition)
watch([query, prefix], () => collapsed.value.clear())

function resetPosition() {
  offset = 0
  cursor.value = ''
  if (viewport.value) viewport.value.scrollTop = Math.min(viewport.value.scrollTop, intro.value!.offsetHeight)
}

function collapseAll() {
  // Include directories hidden beneath a folded parent so they stay folded when it reopens.
  const all = collapsed.value.size
    ? changeRows(props.status!, grouped.value, query.value, prefix.value, new Set()).rows
    : rows.value
  for (const row of all) {
    if (row.path && !row.change) collapsed.value.add(row.key)
  }
  resetPosition()
}

function toggleFilter() {
  filtering.value = !filtering.value
  if (filtering.value) nextTick(() => input.value?.focus())
  else query.value = ''
}

// Folding changes the tree, not the set of comparisons. Only tabs opened
// during the first scan need to follow subsequent batches of that scan.
let order: ReviewOrder | undefined
const scans = new Set<(status: WorkspaceStatus) => void>()
watch([grouped, query, prefix], () => { order = undefined })
watch(() => props.status, (next, previous) => {
  // A late batch may sort ahead of earlier rows. Only an existing review
  // keeps its prefix; another click uses the order the list now shows.
  order = undefined
  if (!next || next.files !== previous?.files) return scans.clear()
  for (const append of scans) append(next)
  if (next.updated) scans.clear()
})

function reviewOrder() {
  if (order) return order
  const status = props.status!
  const filters = [grouped.value, query.value, prefix.value] as const
  const review = newReview({ query: query.value, prefix: prefix.value })
  const seen = new Set<string>()
  function append(next: WorkspaceStatus) {
    const current = grouped.value === filters[0] && query.value === filters[1] && prefix.value === filters[2]
    const all = current && !collapsed.value.size ? rows.value : changeRows(next, ...filters, new Set()).rows
    const added = comparisons(all, seen)
    if (added.length) review.entries = review.entries.concat(added)
    review.incomplete = next.incomplete
  }
  append(status)
  if (props.loading) scans.add(append)
  order = review
  return review
}

function choose(row: ChangeRow) {
  offset = 0
  cursor.value = row.key
  tree.value?.focus({ preventScroll: true })
  if (row.expanded !== undefined) {
    if (row.expanded) collapsed.value.add(row.key)
    else collapsed.value.delete(row.key)
  } else if (props.repository.access === 'trusted') {
    const scope = diffScope(row)
    if (scope) emit('open', props.repository, { path: row.path, scope, order: reviewOrder() })
    else if (row.change?.conflict) emit('open', props.repository, { path: row.path })
  }
}

function keydown(event: KeyboardEvent) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const current = rows.value[active.value]
  let index = active.value
  switch (event.key) {
    case 'ArrowDown': index++; break
    case 'ArrowUp': index--; break
    case 'Home': index = 0; break
    case 'End': index = rows.value.length - 1; break
    case 'ArrowLeft':
    case 'ArrowRight': {
      if (!current) return
      event.preventDefault()
      const right = event.key === 'ArrowRight'
      if (current.expanded !== undefined && current.expanded !== right) return choose(current)
      if (!right && current.parent >= 0) index = current.parent
      else if (right && current.expanded) index++
      else return
      break
    }
    case 'Enter':
    case ' ':
      event.preventDefault()
      if (current) choose(current)
      return
    default: return
  }
  event.preventDefault()
  index = Math.max(0, Math.min(rows.value.length - 1, index))
  cursor.value = rows.value[index]!.key
  list.value.scrollToIndex(index)
}
</script>

<template>
  <div ref="viewport" class="change-list">
    <div ref="intro" class="flow-root px-4 pt-1.5"><slot /></div>
    <div v-if="status && (status.files.size || status.untrackedFolders.length || status.modules.length)" ref="tools" class="tools">
      <div class="summary">
        <span class="total"><slot name="count" :matches="filtered ? model.count : undefined" /></span>
        <div class="controls">
          <div class="segmented-control">
            <label><input v-model="grouped" type="radio" :value="true">{{ t('git.grouped') }}</label>
            <label><input v-model="grouped" type="radio" :value="false">{{ t('git.summary') }}</label>
          </div>
          <button class="toolbar-button" :class="{ invisible: view === 'list' }"
                  :aria-label="t('files.collapseAll')" :title="t('files.collapseAll')" @click="collapseAll">
            <FoldVertical :size="18" />
          </button>
          <button class="toolbar-button" :aria-label="switchViewLabel" :title="switchViewLabel"
                  @click="view = view === 'tree' ? 'list' : 'tree'">
            <component :is="view === 'tree' ? List : ListTree" :size="18" />
          </button>
          <button class="toolbar-button" :aria-label="t('git.filter')" :title="t('git.filter')"
                  :aria-expanded="filtering" @click="toggleFilter">
            <ListFilter :size="18" />
          </button>
        </div>
      </div>
      <div v-if="filtering" class="filter">
        <input ref="input" v-model="query" type="text" :aria-label="t('git.filter')" :placeholder="t('git.filter')"
               autocomplete="off" autocapitalize="off" spellcheck="false" @keydown.esc.stop="toggleFilter">
        <button class="toolbar-button" :aria-label="t('common.close')" @click="toggleFilter"><X :size="17" /></button>
      </div>
      <label v-if="subfolder" class="local">
        <input v-model="local" type="checkbox">
        <i18n-t keypath="git.onlyFolder">
          <template #folder><bdi :title="subfolder">{{ displayPath(subfolder) }}/</bdi></template>
        </i18n-t>
      </label>
    </div>
    <p v-if="clean" class="message">{{ t('git.clean') }}</p>
    <p v-else-if="filtered && !rows.length" class="message" role="status">
      {{ t(loading ? 'git.loading' : 'git.noMatches') }}
    </p>
    <div v-if="rows.length" ref="tree" role="tree" tabindex="0" class="tree" :aria-label="t('git.changes')"
         :aria-activedescendant="active >= 0 ? id + '-' + active : undefined"
         :style="{ height: list.getTotalSize() + 'px' }"
         @focus="active < 0 && (cursor = rows[0]!.key)" @keydown.self="keydown">
      <ChangeEntry v-for="{ slot, row } in visible" :id="id + '-' + slot.index" :key="row.key"
                   :row="row" :flat="view === 'list'" :active="active === slot.index" :trusted="repository.access === 'trusted'"
                   :style="{ height: slot.size + 'px', transform: 'translateY(' + (slot.start - margin) + 'px)' }"
                   @click="choose(row)" />
    </div>
  </div>
</template>

<style scoped>
.change-list { container-type: size; overflow-anchor: none; scrollbar-gutter: stable; }
.tools { padding: 4px 16px; background: var(--surface); border-bottom: 1px solid var(--border); }
@container (height >= 300px) {
  .tools { position: sticky; top: 0; z-index: 1; }
}
.summary, .local, .filter {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
}
.summary { margin-inline: -8px; flex-wrap: wrap-reverse; row-gap: 4px; }
.total {
  /* A fixed basis keeps incoming batches from moving the controls to a different row. */
  flex: 1 0 6em;
  min-width: 0;
  margin-left: 8px;
  font-size: 13px;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  text-wrap: balance;
}
.controls { display: flex; align-items: center; margin-left: auto; }
.segmented-control {
  min-height: max(36px, var(--control-size));
  min-width: 94px;
  margin-right: 8px;
  padding: 0;
  gap: 2px;
  background: none;
}
.segmented-control label {
  flex: auto;
  min-width: 44px;
  padding-inline: 4px;
  font-size: 13px;
  font-weight: 500;
}
.segmented-control label:has(:checked) {
  background: none;
  box-shadow: none;
  font-weight: 600;
}
.segmented-control label:has(:checked)::after {
  content: '';
  position: absolute;
  inset: calc(50% + 11px) 9px auto;
  height: 2px;
  border-radius: 2px;
  background: currentColor;
}
.summary button[aria-expanded="true"] { color: var(--accent); background: var(--soft); }
.filter {
  border: 1px solid var(--input-border);
  border-radius: 9px;
  margin-block: 6px;
  padding-left: 10px;
}
.filter:focus-within { border-color: var(--accent); }
.filter input { min-width: 0; flex: 1; font-size: 16px; outline: none; color: var(--ink); }
.local { min-height: var(--control-size); font-size: 13px; cursor: pointer; }
.local input { accent-color: var(--accent); width: 16px; height: 16px; flex: none; }
.local bdi { overflow-x: auto; white-space: pre; scrollbar-width: none; color: var(--ink); }
.message { margin: 14px 16px; font-size: 14px; color: var(--muted); }
.tree { position: relative; outline: none; }
.tree:focus-visible [aria-selected="true"] { box-shadow: inset 3px 0 var(--accent); }
</style>
