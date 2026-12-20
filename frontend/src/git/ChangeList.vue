<script setup lang="ts">
import { ListFilter, X } from '@lucide/vue'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/vue-virtual'
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Repository } from '../api/git'
import { displayPath } from '../files/directory'
import { compactDensity } from '../preferences'
import ChangeEntry from './ChangeEntry.vue'
import { changeRows, diffScope, type ChangeRow } from './changeRows'
import SimpleDiff from './SimpleDiff.vue'
import type { WorkspaceStatus } from './status'

const props = defineProps<{
  repository: Repository
  folder: string
  status?: WorkspaceStatus
  clean: boolean
  loading: boolean
}>()
defineEmits<{ failed: [reason: string] }>()
const { t } = useI18n()
const grouped = ref(true)
const query = ref('')
const filtering = ref(false)
const local = ref(false)
const subfolder = computed(() => {
  const root = props.repository.root
  const prefix = root === '/' ? '/' : root + '/'
  return props.folder.startsWith(prefix) ? props.folder.slice(prefix.length) : ''
})
const prefix = computed(() => local.value && subfolder.value ? subfolder.value + '/' : '')
const filtered = computed(() => !!(query.value || prefix.value))
const collapsed = ref(new Set<string>())
const model = computed(() => props.status
  ? changeRows(props.status, grouped.value, query.value, prefix.value, collapsed.value)
  : { rows: [], count: 0 })
const rows = computed(() => model.value.rows)
const cursor = ref('')
const active = computed(() => cursor.value ? rows.value.findIndex(row => row.key === cursor.value) : -1)
const preview = shallowRef<ChangeRow>()
const id = useId()
const viewport = useTemplateRef('viewport')
const intro = useTemplateRef('intro')
const tools = useTemplateRef('tools')
const input = useTemplateRef('input')
const tree = useTemplateRef('tree')
const margin = ref(0)
const sticky = ref(0)
const rowHeight = computed(() => compactDensity.value ? 36 : 48)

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
watch([query, prefix, grouped], () => {
  cursor.value = ''
  if (viewport.value) viewport.value.scrollTop = Math.min(viewport.value.scrollTop, intro.value!.offsetHeight)
})
watch([query, prefix], () => collapsed.value.clear())

function toggleFilter() {
  filtering.value = !filtering.value
  if (filtering.value) nextTick(() => input.value?.focus())
  else query.value = ''
}

function choose(row: ChangeRow) {
  cursor.value = row.key
  tree.value?.focus({ preventScroll: true })
  if (row.expanded !== undefined) {
    if (row.expanded) collapsed.value.add(row.key)
    else collapsed.value.delete(row.key)
  } else if (props.repository.access === 'trusted' && (row.change?.conflict || diffScope(row))) {
    preview.value = row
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
        <div class="segmented-control">
          <label><input v-model="grouped" type="radio" :value="true">{{ t('git.grouped') }}</label>
          <label><input v-model="grouped" type="radio" :value="false">{{ t('git.all') }}</label>
        </div>
        <button class="toolbar-button" :aria-label="t('git.filter')" :title="t('git.filter')"
                :aria-expanded="filtering" @click="toggleFilter">
          <ListFilter :size="18" />
        </button>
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
                   :row="row" :active="active === slot.index" :trusted="repository.access === 'trusted'"
                   :style="{ height: slot.size + 'px', transform: 'translateY(' + (slot.start - margin) + 'px)' }"
                   @click="choose(row)" />
    </div>
    <SimpleDiff v-if="preview" :repository="repository" :change="preview.change!" :scope="diffScope(preview)"
                @failed="$emit('failed', $event)" @close="preview = undefined" />
  </div>
</template>

<style scoped>
.change-list { container-type: size; overflow-anchor: none; }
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
.summary { margin-right: -8px; }
.total { flex: 1; font-size: 13px; line-height: 1.25; font-variant-numeric: tabular-nums; }
.segmented-control { flex: none; min-width: 120px; }
.segmented-control label { padding-inline: 6px; font-size: 13px; }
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
