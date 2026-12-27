<script setup lang="ts">
import { TriangleAlert, X } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from '../files/directory'
import { pausedChange, tabLabel, tabPath } from '../reader/reader'
import { scrollHorizontally } from '../scroll'
import TabIcon from './TabIcon.vue'
import type { ReadingTab } from './tabs'

const props = defineProps<{
  root: string; tabs: ReadingTab[]; otherTabs: ReadingTab[]; active: ReadingTab; activeWarning?: string
}>()
const emit = defineEmits<{
  select: [tab: ReadingTab]
  close: [tab: ReadingTab]
  move: [tab: ReadingTab, index: number]
  menu: [tab: ReadingTab, event: MouseEvent | KeyboardEvent]
}>()
const { t } = useI18n()
const bar = useTemplateRef('bar')

const labels = computed(() => {
  // The same file can be open in both panes. Only distinct paths need disambiguation.
  const paths = new Map<string, string[]>()
  for (const { source } of [...props.tabs, ...props.otherTabs]) {
    const path = tabPath(source, props.root)
    paths.set(path, path.split('/'))
  }
  return props.tabs.map(tab => {
    const path = tabPath(tab.source, props.root)
    const parts = paths.get(path)!
    // Show one component beyond the longest shared suffix, including the file name.
    let depth = 0
    for (const other of paths.values()) {
      if (parts === other) continue
      let shared = 0
      while (shared < parts.length && parts.at(-1 - shared) === other.at(-1 - shared)) shared++
      depth = Math.max(depth, shared)
    }
    const directory = depth ? parts.slice(-1 - depth, -1).join('/') || '.' : ''
    const scope = tabLabel(tab.source, t)
    const change = pausedChange(tab.source, t)
    const warning = tab === props.active ? props.activeWarning : undefined
    const missing = !tab.source.scope && tab.source.refreshError === 'notFound'
    return {
      tab, missing, name: displayPath(parts.at(-1)!), scope, change, warning, directory: displayPath(directory),
      path: [displayPath(path), scope, tab.source.paused && t('reader.paused'), change, warning].filter(Boolean).join(' '),
    }
  })
})

function showActive() {
  bar.value?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

const resize = new ResizeObserver(showActive)
onMounted(() => resize.observe(bar.value!))
onUnmounted(() => resize.disconnect())
watch([labels, () => props.active], ([next, active], [previous, lastActive]) => {
  if (active !== lastActive || next.some(({ tab, directory, scope }, index) =>
    tab !== previous[index]?.tab || directory !== previous[index]?.directory || scope !== previous[index]?.scope)) showActive()
}, { flush: 'post' })

function keydown(event: KeyboardEvent, index: number) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  switch (event.key) {
    case 'ContextMenu':
    case 'F10':
      if (event.key === 'F10' && !event.shiftKey) return
      event.preventDefault()
      emit('menu', props.tabs[index]!, event)
      return
    case 'ArrowLeft': index--; break
    case 'ArrowRight': index++; break
    case 'Home': index = 0; break
    case 'End': index = props.tabs.length - 1; break
    default: return
  }
  event.preventDefault()
  bar.value!.children[index]?.querySelector('button')?.focus()
}

function focusActive() {
  bar.value?.querySelector<HTMLElement>('[aria-current]')?.focus()
}

defineExpose({ focusActive, showActive })

function close(event: MouseEvent, tab: ReadingTab) {
  emit('close', tab)
  if (!event.detail) nextTick(focusActive)
}

let dragged: ReadingTab | undefined
const insertion = ref<number>()

function prepareDrag(event: PointerEvent) {
  const button = event.currentTarget as HTMLButtonElement
  const other = bar.value?.querySelector<HTMLElement>('.tab:not(.active)')
  button.draggable = event.pointerType === 'mouse' && !!other?.offsetWidth
}

function startDrag(event: DragEvent, tab: ReadingTab) {
  dragged = tab
  event.dataTransfer!.effectAllowed = 'move'
  event.dataTransfer!.setData('application/x-porthole-tab', '')
}

function dragOver(event: DragEvent) {
  if (!dragged) return
  event.preventDefault()
  let index = 0
  for (const item of bar.value!.children) {
    const bounds = item.getBoundingClientRect()
    if (event.clientX < bounds.left + bounds.width / 2) break
    index++
  }
  insertion.value = index
}

function endDrag() {
  dragged = undefined
  insertion.value = undefined
}

function drop(event: DragEvent) {
  if (!dragged || insertion.value === undefined) return
  event.preventDefault()
  const from = props.tabs.indexOf(dragged)
  const to = insertion.value > from ? insertion.value - 1 : insertion.value
  if (from >= 0 && from !== to) emit('move', dragged, to)
  endDrag()
}
</script>

<template>
  <nav ref="bar" class="tab-bar" :aria-label="t('tabs.title')" @wheel="scrollHorizontally"
       @dragover="dragOver" @drop="drop" @dragend="endDrag">
    <div v-for="({ tab, name, directory, scope, change, warning, path, missing }, index) in labels" :key="tab.id"
         class="tab" :class="{ active: tab === active, before: insertion === index, after: insertion === index + 1 }"
         @mousedown.right.prevent @contextmenu.prevent="emit('menu', tab, $event)" @keydown="keydown($event, index)">
      <button class="select" :aria-current="tab === active || undefined" :tabindex="tab === active ? 0 : -1"
              :title="path" :aria-label="missing ? path + ' ' + t('reader.error.notFound') : path"
              :aria-description="tab.pinned ? t('tabs.pinned') : undefined" :aria-busy="tab.refreshing"
              @click="emit('select', tab)" @pointerdown="prepareDrag" @dragstart="startDrag($event, tab)">
        <TabIcon :tab="tab" :size="16" />
        <span>
          <span class="name">
            <bdi :class="{ 'line-through': missing }">{{ name }}</bdi>
            <TriangleAlert v-if="warning" class="text-(--warning)" :size="15" aria-hidden="true" />
            <svg v-if="tab.source.paused" width="16" height="16" aria-hidden="true">
              <path d="M2 4v8 M7 4v8" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" />
              <circle v-if="change" cx="13.5" cy="3.5" r="2.5" fill="var(--warning)" />
            </svg>
            <span v-if="scope" class="diff-scope">{{ scope }}</span>
          </span>
          <bdi v-if="directory" class="directory">{{ directory }}</bdi>
        </span>
      </button>
      <button class="close" :tabindex="tab === active ? 0 : -1" :title="t('tabs.close')"
              :aria-label="t('tabs.close') + ' ' + path" @click="close($event, tab)">
        <X :size="15" />
      </button>
    </div>
  </nav>
</template>

<style scoped>
.tab-bar {
  container-type: inline-size;
  display: flex;
  flex: 1;
  align-self: stretch;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  color: var(--muted);
  border-left: 1px solid var(--border);
}

.tab {
  display: flex;
  flex: none;
  max-width: min(300px, 100%);
  border-right: 1px solid var(--border);
  position: relative;
}

.tab.active {
  color: var(--accent);
  background: var(--surface);
  box-shadow: inset 0 2px var(--accent);
}

.inactive .tab.active {
  color: var(--ink);
  box-shadow: inset 0 2px var(--input-border);
}

button:focus-visible {
  outline-offset: -3px;
}

.select {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
  padding-left: 10px;
  text-align: left;
  font-size: 14px;
  line-height: 17px;
}

.select span { min-width: 0; }
.select svg { flex: none; }

.name {
  display: flex;
  align-items: center;
  gap: 7px;
}

bdi {
  display: block;
  white-space: pre;
  overflow: hidden;
  text-overflow: ellipsis;
}

.directory {
  font-size: 12px;
  color: var(--muted);
}

.close {
  display: grid;
  place-items: center;
  flex: none;
  width: var(--control-size);
  min-height: var(--control-size);
  color: var(--muted);
}

.close svg {
  box-sizing: content-box;
  padding: 4px;
  border-radius: 6px;
}

/* Use the pane width so stacked panes show the same layout despite different tools. */
@container pane (width < 440px) {
  .tab:not(.active), .select > svg:not(.pin) { display: none; }
  .tab.active { flex: 1; min-width: 0; max-width: none; }
  .select { flex: 1; }
  .select:not(:has(.pin)) { padding-left: 16px; }

  .name:only-child bdi {
    display: -webkit-box;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
}

/* The list still has a close button when the pane tools leave little room. */
@container (width < 110px) {
  .close, .select > svg { display: none; }
  .select { padding-inline: 16px 4px; }
}

@media (hover: hover) {
  .tab:not(.active):hover { background: var(--soft); }
  .close:hover { color: var(--accent); }
  .close:hover svg { background: color-mix(in srgb, currentColor 16%, transparent); }
}

.before::before, .after:last-child::after {
  content: '';
  position: absolute;
  inset-block: 0;
  width: 3px;
  background: var(--accent);
  pointer-events: none;
}

.after:last-child::after { right: 0; }
</style>
