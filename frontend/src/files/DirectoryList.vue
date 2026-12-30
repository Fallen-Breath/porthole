<script setup lang="ts">
import { FolderOpen, TextSearch, TriangleAlert } from '@lucide/vue'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/vue-virtual'
import { TooltipProvider } from 'reka-ui'
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DirectoryEntry } from '../api/directory'
import { useNotices } from '../notices'
import { compactDensity } from '../preferences'
import FileActions from './FileActions.vue'
import FileEntry from './FileEntry.vue'
import { absolutePath, displayPath, isFolder, type Directory, type Location } from './directory'
import { matchingFolders, showHidden, view, visibleEntries } from './listing'
import { fileRows, listingWarning, type FileRow, type Part } from './rows'

const props = defineProps<{
  directory: Directory
  branches?: ReadonlyMap<string, Directory>
  reading: ReadonlyMap<string, unknown>
  folderPrefix?: string
  cursor: string
  opening?: readonly string[]
  canSplit?: boolean
  revealedPath?: string
  fileMark?: (path: string, folderPath?: string) => string | undefined
}>()
const emit = defineEmits<{
  navigate: [target: Location]
  collapse: [path: string]
  retryRefresh: [path: string]
  moveCursor: [path: string, source?: 'focus']
  open: [path: string, item: DirectoryEntry, other?: boolean]
  search: [path: string]
}>()
const { t } = useI18n()
const notices = useNotices()
const viewport = useTemplateRef('viewport')
const id = useId()
const actions = shallowRef<{ location: Location; item: DirectoryEntry; anchor?: DOMRect }>()
const tree = computed(() => !!props.branches && view.value === 'tree')
const root = computed(() => tree.value ? props.branches!.get('')! : props.directory)
const reveal = computed(() => showHidden.value ? '' : props.revealedPath || (tree.value ? props.directory.path : ''))
const selecting = computed(() => props.folderPrefix !== undefined)
const folders = computed(() => selecting.value ? visibleEntries(root.value.listing.entries, true) : undefined)
const model = computed(() => {
  const items = folders.value && props.folderPrefix ? matchingFolders(folders.value, props.folderPrefix) : folders.value
  return fileRows(root.value, tree.value ? props.branches : undefined, items, reveal.value)
})
const selected = computed(() => props.cursor || (props.folderPrefix && model.value.rows[0]?.path) || '')
const active = computed(() => model.value.indices.get(selected.value) ?? -1)
const filtered = computed(() => !selecting.value && root.value.listing.entries.length && !model.value.rows.length)
const itemCount = computed(() => (folders.value ?? root.value.listing.entries).length)
const warning = computed(() => listingWarning(root.value.listing, itemCount.value))
const emptyMessage = computed(() => {
  if (warning.value && !folders.value?.length) return 'files.status.' + warning.value
  if (props.folderPrefix) return 'files.status.noMatchingFolders'
  return selecting.value ? 'files.status.noFolders' : 'files.status.emptyFolder'
})
const rowHeight = computed(() => compactDensity.value ? 36 : 54)

watch(model, ({ indices }) => {
  if (actions.value && !indices.has(actions.value.location.path)) actions.value = undefined
})

watch(() => itemCount.value ? warning.value : undefined, (issue, _, onCleanup) => {
  if (issue) {
    notices.show('incomplete', { message: 'files.status.' + issue })
    onCleanup(() => notices.close('incomplete'))
  }
}, { immediate: true })

const list = useVirtualizer(computed(() => {
  const index = active.value
  return {
    count: model.value.rows.length,
    getScrollElement: () => viewport.value,
    estimateSize: () => rowHeight.value,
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

function scrollTop() {
  return viewport.value?.scrollTop ?? 0
}

const scrollRequest = shallowRef<{ offset: number }>()

function restoreScroll(offset: number) {
  scrollRequest.value = { offset }
}

// Follow navigation, not index changes caused by a refreshed listing.
watch([
  () => scrollRequest.value, selected, () => props.folderPrefix, tree, () => absolutePath(root.value),
], async ([request], [previous]) => {
  await nextTick()
  if (request && request !== previous) list.value.scrollToOffset(request.offset)
  else if (active.value >= 0) list.value.scrollToIndex(active.value)
  else {
    list.value.scrollToOffset(0)
    focusRow()
  }
}, { flush: 'post' })

// Preserve the first visible row even when the selected entry has scrolled out of view.
watch(rowHeight, async (height, previous) => {
  const top = scrollTop() / previous
  list.value.measure()
  await nextTick()
  if (viewport.value) list.value.scrollToOffset(top * height)
})

function select(path: string) {
  viewport.value?.focus({ preventScroll: true })
  if (!tree.value && props.cursor !== path) emit('moveCursor', path)
  emit('navigate', { root: props.directory.root, path })
}

let preserveScroll = false

function focusRow() {
  // Pointer focus happens before click. Scrolling here would move the row under the pointer.
  if (preserveScroll || !viewport.value?.matches(':focus-visible')) return
  if (active.value >= 0) list.value.scrollToIndex(active.value)
  else if (!props.revealedPath) emit('moveCursor', model.value.rows[0]!.path, 'focus')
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

const actionMark = computed(() => {
  if (!actions.value || !props.fileMark) return
  const { item, location: { path } } = actions.value
  const kind = props.fileMark(path, isFolder(item) ? path : undefined)
  if (kind) return { kind, label: t('git.kind.' + kind) }

  // The dot on a compact row can refer to a folder above the selected segment.
  const index = model.value.indices.get(path)
  if (index === undefined) return
  const first = model.value.rows[index]!.parts[0]!
  if (first.path !== path && props.fileMark(first.path, first.path) === 'folder') {
    return { kind: 'folder', label: t('git.changesUnder', { name: displayPath(first.item.name) }) }
  }
})

function showActions(part: Part, anchor?: DOMRect) {
  if (selecting.value) return
  viewport.value?.focus({ preventScroll: true })
  emit('moveCursor', part.path)
  actions.value = { item: part.item, location: { root: props.directory.root, path: part.path }, anchor }
}

const searchableFolder = computed(() => {
  if (!actions.value || !isFolder(actions.value.item) || actions.value.item.error) return false
  // The browser can enter directory links, but neither search follows them.
  let parent = ''
  for (const name of actions.value.location.path.split('/')) {
    if (name === '.git' || props.branches?.get(parent)?.listing.entries.find(item => item.name === name)?.link) return false
    parent = parent ? parent + '/' + name : name
  }
  return true
})

function enter(row: FileRow) {
  if (!selecting.value && row.item.info?.kind === 'file' && !row.item.error) {
    viewport.value?.focus({ preventScroll: true })
    emit('open', row.path, row.item)
  } else if (isFolder(row.item) && !row.item.error) toggle(row)
  else showActions(row)
}

function focus(revealSelection = false) {
  preserveScroll = !revealSelection
  viewport.value?.focus({ preventScroll: true })
  preserveScroll = false
  if (revealSelection && active.value >= 0) list.value.scrollToIndex(active.value)
}

defineExpose({ focus, scrollTop, restoreScroll })

function keydown(event: KeyboardEvent) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const { rows } = model.value
  let index = active.value
  const row = rows[index]
  switch (event.key) {
    case 'ContextMenu':
    case 'F10':
      if (row && !selecting.value && (event.key !== 'F10' || event.shiftKey)) {
        event.preventDefault()
        const entry = document.getElementById(id + '-' + index)
        entry?.scrollIntoView({ block: 'nearest' })
        const target = row.parts.find(part => part.path === props.cursor) ?? row
        showActions(target, entry?.getBoundingClientRect())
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
      if (adjacent) return emit('moveCursor', adjacent.path)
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
    <FileActions v-if="actions" :key="actions.location.path" v-bind="actions" :size="actions.item.info?.size"
                 :can-split="canSplit" :mark="actionMark"
                 @split="emit('open', actions.location.path, actions.item, true)" @close="actions = undefined">
      <button v-if="searchableFolder" class="action" @click="emit('search', actions.location.path); actions = undefined">
        <TextSearch :size="17" />{{ t('search.inFolder') }}
      </button>
    </FileActions>
    <div v-if="filtered" class="empty" role="status">
      {{ t('files.status.onlyHidden') }}
      <button class="toolbar-button" @click="showHidden = true">{{ t('files.options.showHidden') }}</button>
    </div>
    <div v-else-if="!model.rows.length" class="empty" role="status">
      <TriangleAlert v-if="root.listing.incomplete" :size="28" />
      <FolderOpen v-else :size="32" :stroke-width="1.5" />
      {{ t(emptyMessage) }}
    </div>
    <TooltipProvider v-else :delay-duration="300" disable-hoverable-content disable-closing-trigger>
      <div v-if="!selecting && !tree" class="headings density-aware" aria-hidden="true">
        <span>{{ t('files.fields.name') }}</span>
        <span>{{ t('files.fields.size') }}</span>
        <span class="modified">{{ t('files.fields.modified') }}</span>
      </div>
      <div ref="viewport" class="viewport density-aware" :role="tree ? 'tree' : 'listbox'" tabindex="0"
           :aria-label="t(selecting ? 'files.folders' : tree ? 'files.tree' : 'files.title')"
           :aria-activedescendant="active >= 0 ? id + '-' + active : undefined"
           @focus="focusRow"
           @keydown.self="keydown">
        <div :style="{ height: list.getTotalSize() + 'px' }">
          <FileEntry v-for="{ slot, row } in visible" :id="id + '-' + slot.index" :key="row.path"
                     :mark="fileMark?.(row.path, isFolder(row.item) ? row.parts[0]!.path : undefined)"
                     :row="row" :tree="tree" :class="{ dense: compactDensity }" :selecting="selecting" :active="slot.index === active"
                     :selected="slot.index === active ? selected : ''" :busy="reading.has(row.path) || !!opening?.includes(row.path)"
                     :style="{ height: slot.size + 'px', transform: 'translateY(' + slot.start + 'px)' }"
                     @enter="enter(row)" @select="select" @actions="showActions"
                     @retry-refresh="emit('retryRefresh', $event)" />
        </div>
      </div>
    </TooltipProvider>
  </div>
</template>

<style scoped>
.directory-list {
  container-type: inline-size;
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
  outline: none;
}

.viewport:focus-visible .entry.active {
  box-shadow: inset 3px 0 var(--accent);
}

.headings {
  display: none;
  overflow: hidden;
  scrollbar-gutter: stable;
  background: var(--soft);
  font-weight: 600;
  height: 38px;
  flex: none;
  color: var(--muted);
  font-size: 13px;
}

@container (min-width: 480px) {
  .viewport, .headings {
    --file-columns: minmax(0, 1fr) 88px var(--control-size);
    --file-padding: 0 6px 0 14px;
  }

  .headings {
    display: grid;
    grid-template-columns: var(--file-columns);
    padding: var(--file-padding);
    align-items: center;
    gap: 10px;
  }
}

@container (width < 680px) {
  .modified { display: none; }
}

@container (min-width: 680px) {
  .viewport, .headings {
    --file-columns: minmax(0, 1fr) 88px 180px var(--control-size);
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
