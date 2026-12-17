<script setup lang="ts">
import { Pin, X } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from '../files/directory'
import { fileIcon } from '../files/display'
import { scrollHorizontally } from '../scroll'
import type { ReadingTab } from './tabs'

const props = defineProps<{ tabs: ReadingTab[]; active: ReadingTab }>()
const emit = defineEmits<{
  select: [tab: ReadingTab]
  close: [tab: ReadingTab]
  move: [tab: ReadingTab, index: number]
  menu: [tab: ReadingTab, event: MouseEvent | KeyboardEvent]
}>()
const { t } = useI18n()
const bar = useTemplateRef('bar')

const labels = computed(() => {
  const paths = props.tabs.map(tab => tab.source.path.split('/'))
  return props.tabs.map((tab, index) => {
    const parts = paths[index]!
    // Show one component beyond the longest shared suffix, including the file name.
    let depth = 0
    for (const other of paths) {
      if (parts === other) continue
      let shared = 0
      while (shared < parts.length && parts.at(-1 - shared) === other.at(-1 - shared)) shared++
      depth = Math.max(depth, shared)
    }
    const directory = depth ? parts.slice(-1 - depth, -1).join('/') || '.' : ''
    return { tab, name: displayPath(parts.at(-1)!), directory: displayPath(directory), path: displayPath(tab.source.path) }
  })
})

function showActive() {
  bar.value?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

const resize = new ResizeObserver(showActive)
onMounted(() => resize.observe(bar.value!))
onUnmounted(() => resize.disconnect())
watch([labels, () => props.active], showActive, { flush: 'post' })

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

defineExpose({ focusActive })

function close(event: MouseEvent, tab: ReadingTab) {
  emit('close', tab)
  if (!event.detail) nextTick(focusActive)
}

let dragged: ReadingTab | undefined
const insertion = ref<number>()

function prepareDrag(event: PointerEvent) {
  const button = event.currentTarget as HTMLButtonElement
  button.draggable = event.pointerType === 'mouse'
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
  <nav ref="bar" class="tab-bar density-aware" :aria-label="t('readingTabs')" @wheel="scrollHorizontally"
       @dragover="dragOver" @drop="drop" @dragend="endDrag">
    <div v-for="({ tab, name, directory, path }, index) in labels" :key="tab.source.path"
         class="tab" :class="{ active: tab === active, before: insertion === index, after: insertion === index + 1 }"
         @contextmenu.prevent="emit('menu', tab, $event)" @keydown="keydown($event, index)">
      <button class="select" :aria-current="tab === active || undefined" :tabindex="tab === active ? 0 : -1"
              :title="path" :aria-label="path" :aria-description="tab.pinned ? t('pinned') : undefined"
              @click="emit('select', tab)" @pointerdown="prepareDrag" @dragstart="startDrag($event, tab)">
        <component :is="tab.pinned ? Pin : fileIcon(tab.source.path)" :size="16" class="shrink-0" />
        <bdi>{{ name }}</bdi>
        <bdi v-if="directory" class="directory">{{ directory }}</bdi>
      </button>
      <button class="close" :tabindex="tab === active ? 0 : -1" :title="t('closeTab')"
              :aria-label="t('closeTab') + ' ' + path" @click="close($event, tab)">
        <X :size="15" />
      </button>
    </div>
  </nav>
</template>

<style scoped>
.tab-bar {
  display: flex;
  flex: none;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  background: var(--page);
  color: var(--muted);
  border-bottom: 1px solid var(--border);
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

button:focus-visible {
  outline-offset: -3px;
}

.select {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
  padding-left: 10px;
  font-size: 14px;
}

bdi {
  white-space: pre;
  overflow: hidden;
  text-overflow: ellipsis;
}

.directory {
  flex: none;
  max-width: 50%;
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

@media (hover: hover) {
  .tab:not(.active):hover { background: var(--soft); }
  .close:hover { background: var(--selected); color: var(--accent); }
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
