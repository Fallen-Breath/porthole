<script setup lang="ts">
import { FolderOpen, TriangleAlert } from '@lucide/vue'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/vue-virtual'
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DirectoryEntry } from '../api/directory'
import { useNotices } from '../notices'
import FileActions from './FileActions.vue'
import FileEntry from './FileEntry.vue'
import { absolutePath, type Directory, type Location } from './directory'
import { isFolder, showHidden } from './display'
import { fileRows, type FileRow, type Part } from './rows'

const props = defineProps<{
  directory: Directory
  branches?: ReadonlyMap<string, Directory>
  reading: ReadonlyMap<string, unknown>
  selecting?: boolean
  cursor: string
}>()
const emit = defineEmits<{
  navigate: [target: Location]
  collapse: [path: string]
  moveCursor: [path: string]
}>()
const { t } = useI18n()
const notices = useNotices()
const viewport = useTemplateRef('viewport')
const id = useId()
const actions = shallowRef<{ location: Location; item: DirectoryEntry }>()
const root = computed(() => props.branches?.get('') ?? props.directory)
const tree = computed(() => !!props.branches)
const reveal = computed(() => tree.value && !showHidden.value ? props.directory.path : '')
const model = computed(() => fileRows(root.value, props.branches, props.selecting, reveal.value))
const active = computed(() => model.value.indices.get(props.cursor) ?? -1)
const filtered = computed(() => !props.selecting && root.value.listing.entries.length && !model.value.rows.length)
const rowHeight = 54

watch(root, (directory, _, onCleanup) => {
  if (directory.listing.incomplete && directory.listing.entries.length) {
    notices.show('incomplete', { message: 'incomplete' })
    onCleanup(() => notices.close('incomplete'))
  }
}, { immediate: true })

const list = useVirtualizer(computed(() => {
  const index = active.value
  return {
    count: model.value.rows.length,
    getScrollElement: () => viewport.value,
    estimateSize: () => rowHeight,
    overscan: 4,
    // Keep the active descendant mounted during touch or wheel scrolling.
    rangeExtractor(range: Range) {
      const indices = defaultRangeExtractor(range)
      if (index >= 0 && index < range.count && !indices.includes(index)) indices.push(index)
      return indices
    },
  }
}))
const visible = computed(() => list.value.getVirtualItems().map(slot => ({
  slot, row: model.value.rows[slot.index]!,
})))

// Wait for the virtualizer to attach when leaving an empty folder.
watch([active, () => props.cursor, tree, () => absolutePath(root.value)], async () => {
  await nextTick()
  if (active.value >= 0) list.value.scrollToIndex(active.value)
  else list.value.scrollToOffset(0)
}, { flush: 'post' })

function select(path: string) {
  viewport.value?.focus({ preventScroll: true })
  if (!tree.value && props.cursor !== path) emit('moveCursor', path)
  emit('navigate', { root: props.directory.root, path })
}

function focusTree() {
  // Pointer focus happens before click. Scrolling here would move the row under the pointer.
  if (tree.value && !props.cursor && viewport.value?.matches(':focus-visible')) {
    emit('moveCursor', model.value.rows[0]!.path)
  }
}

function toggle(row: FileRow) {
  if (!isFolder(row.item) || row.item.error) return
  if (tree.value && (row.expanded || props.reading.has(row.path))) {
    viewport.value?.focus({ preventScroll: true })
    emit('collapse', row.parts[0]!.path)
  } else {
    select(row.path)
  }
}

function showActions(part: Part) {
  if (props.selecting) return
  viewport.value?.focus({ preventScroll: true })
  emit('moveCursor', part.path)
  actions.value = { item: part.item, location: { root: props.directory.root, path: part.path } }
}

function enter(row: FileRow) {
  if (isFolder(row.item) && !row.item.error) toggle(row)
  else showActions(row)
}

function keydown(event: KeyboardEvent) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const { rows } = model.value
  let index = active.value
  const row = rows[index]
  switch (event.key) {
    case 'ContextMenu':
    case 'F10':
      if (row && !props.selecting && (event.key !== 'F10' || event.shiftKey)) {
        event.preventDefault()
        showActions(row.parts.find(part => part.path === props.cursor) ?? row)
      }
      return
    case 'ArrowDown': index++; break
    case 'ArrowUp': index--; break
    case 'Home': index = 0; break
    case 'End': index = rows.length - 1; break
    case 'ArrowLeft':
    case 'ArrowRight': {
      if (!tree.value || !row) return
      event.preventDefault()
      const right = event.key === 'ArrowRight'
      const part = row.parts.findIndex(p => p.path === props.cursor)
      const adjacent = row.parts[part + (right ? 1 : -1)]
      if (adjacent) return select(adjacent.path)
      if (right && row.expanded && rows[index + 1]?.parent === index) index++
      else if (!right && !row.expanded && row.parent >= 0) index = row.parent
      else if (right !== row.expanded) return toggle(row)
      else return
      break
    }
    case 'Enter':
    case ' ':
      event.preventDefault()
      if (row) enter(row)
      return
    default: return
  }
  event.preventDefault()
  index = Math.min(rows.length - 1, Math.max(0, index))
  // Home or End can target the same row after it has scrolled out of view.
  if (index === active.value) list.value.scrollToIndex(index)
  emit('moveCursor', rows[index]!.path)
}
</script>

<template>
  <div class="directory-list">
    <FileActions v-if="actions" v-bind="actions" @close="actions = undefined" />
    <div v-if="filtered" class="empty" role="status">
      {{ t('onlyHidden') }}
      <button class="toolbar-button" @click="showHidden = true">{{ t('showHidden') }}</button>
    </div>
    <div v-else-if="!model.rows.length" class="empty" role="status">
      <TriangleAlert v-if="root.listing.incomplete" :size="28" />
      <FolderOpen v-else :size="32" :stroke-width="1.5" />
      {{ root.listing.incomplete ? t('noneShown') : t(selecting ? 'noFolders' : 'emptyFolder') }}
    </div>
    <template v-else>
      <div v-if="!selecting" class="headings" aria-hidden="true">
        <span>{{ t('name') }}</span><span>{{ t('size') }}</span><span>{{ t('modified') }}</span>
      </div>
      <div ref="viewport" class="viewport" :role="tree ? 'tree' : 'listbox'" tabindex="0"
           :aria-label="t(selecting ? 'folders' : tree ? 'fileTree' : 'files')"
           :aria-activedescendant="active >= 0 ? id + '-' + active : undefined"
           @focus="focusTree"
           @keydown.self="keydown">
        <div :style="{ height: list.getTotalSize() + 'px' }">
          <FileEntry v-for="{ slot, row } in visible" :id="id + '-' + slot.index" :key="row.path"
                     :row="row" :tree="tree" :selecting="selecting" :active="slot.index === active"
                     :selected="slot.index === active ? cursor : ''" :busy="reading.has(row.path)"
                     :style="{ height: slot.size + 'px', transform: 'translateY(' + slot.start + 'px)' }"
                     @enter="enter(row)" @select="select" @actions="showActions" />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.directory-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}

.viewport {
  min-height: 0;
  flex: 1;
  position: relative;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  outline-offset: -2px;
}

.viewport:focus-visible {
  outline: 2px solid var(--accent);
}

.headings {
  display: none;
  background: var(--soft);
  font-weight: 600;
  height: 38px;
  flex: none;
  color: var(--muted);
  font-size: 13px;
}

@media (min-width: 760px) {
  .directory-list {
    --file-columns: minmax(0, 1fr) 112px 190px 44px;
    --file-padding: 0 12px 0 22px;
  }

  .headings {
    display: grid;
    grid-template-columns: var(--file-columns);
    padding: var(--file-padding);
    align-items: center;
    gap: 10px;
  }
}

.empty {
  margin: auto;
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 24px;
  font-size: 15px;
  color: var(--subtle);
}

.empty button {
  color: var(--accent);
}
</style>
