<script setup lang="ts">
import {
  ChevronRight, File, FileCode, FileText, Folder, FolderOpen, Image, Link2, LoaderCircle, TriangleAlert,
} from '@lucide/vue'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/vue-virtual'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DirectoryEntry } from '../api/directory'
import {
  absolutePath, childOf, displayPath, type Directory, type DirectoryFailure, type Location,
} from './directory'
import DirectoryNotice from './DirectoryNotice.vue'

const props = defineProps<{
  directory: Directory
  selecting?: boolean
  pending?: Location
  failure?: DirectoryFailure
}>()
const emit = defineEmits<{ navigate: [target: Location]; retry: [] }>()
const { t, locale } = useI18n()
const viewport = useTemplateRef('viewport')
const id = useId()
const cursor = ref(-1)
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const date = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }))
const rowHeight = 54
const showNotice = ref(true)

// Retrying a failure should not bring back an earlier incomplete listing's notice.
watch([() => props.directory, () => props.failure], ([directory, failure], [previous]) => {
  showNotice.value = !!failure || directory !== previous
})

function isFolder(entry: DirectoryEntry) {
  return entry.info?.kind === 'directory'
}

function fileIcon(entry: DirectoryEntry) {
  if (isFolder(entry)) return Folder
  if (/\.(png|svg|webp|gif|jpe?g)$/i.test(entry.name)) return Image
  if (/\.(json|toml|vue|[jt]sx?|go|java|py|rs|c(pp)?|css|html|sh)$/i.test(entry.name)) return FileCode
  return entry.info?.kind === 'file' ? FileText : File
}

function formatSize(n: number) {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(n, 1)) / 10))
  return Number((n / 1024 ** i).toFixed(1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
}

const entries = computed(() => {
  const items = props.directory.listing.entries
  const visible = props.selecting ? items.filter(item => isFolder(item) || item.error) : items.slice()
  return visible.sort((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || order.compare(a.name, b.name))
})

const list = useVirtualizer(computed(() => {
  const active = cursor.value
  return {
    count: entries.value.length,
    getScrollElement: () => viewport.value,
    estimateSize: () => rowHeight,
    overscan: 4,
    // Keep the active descendant mounted during touch or wheel scrolling.
    rangeExtractor(range: Range) {
      const indices = defaultRangeExtractor(range)
      if (active >= 0 && active < range.count && !indices.includes(active)) indices.push(active)
      return indices
    },
  }
}))
const rows = computed(() => list.value.getVirtualItems().map(row => ({
  row, item: entries.value[row.index]!,
})))

watch([entries, () => absolutePath(props.directory)], async ([items, path], [oldItems, previous]) => {
  const prefix = path === '/' ? path : path + '/'
  const child = previous.startsWith(prefix) ? previous.slice(prefix.length).split('/')[0] : undefined
  const name = path === previous ? oldItems[cursor.value]?.name : child
  cursor.value = name ? items.findIndex(e => e.name === name) : -1
  if (path === previous) return

  // An empty directory has no scroll element. Let the virtualizer attach to its parent list.
  await nextTick()
  if (cursor.value >= 0) list.value.scrollToIndex(cursor.value, { align: 'center' })
  else list.value.scrollToOffset(0)
}, { flush: 'post' })

function enter(item: DirectoryEntry) {
  if (isFolder(item) && !item.error) emit('navigate', childOf(props.directory, item.name))
}

function keydown(event: KeyboardEvent) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  let index = cursor.value
  const last = entries.value.length - 1
  switch (event.key) {
    case 'ArrowDown': index++; break
    case 'ArrowUp': index--; break
    case 'Home': index = 0; break
    case 'End': index = last; break
    case 'Enter':
    case ' ': {
      event.preventDefault()
      const item = entries.value[index]
      if (item) enter(item)
      return
    }
    default: return
  }
  event.preventDefault()
  cursor.value = Math.min(last, Math.max(0, index))
  list.value.scrollToIndex(cursor.value)
}
</script>

<template>
  <div class="directory-list" :class="{ selecting }">
    <div v-if="!entries.length" class="empty" role="status">
      <TriangleAlert v-if="directory.listing.incomplete" :size="28" />
      <FolderOpen v-else :size="32" :stroke-width="1.5" />
      {{ directory.listing.incomplete ? t('noneShown') : t(selecting ? 'noFolders' : 'emptyFolder') }}
    </div>
    <template v-else>
      <div v-if="!selecting" class="columns headings" aria-hidden="true">
        <span>{{ t('name') }}</span><span>{{ t('size') }}</span><span>{{ t('modified') }}</span>
      </div>
      <div ref="viewport" class="viewport" role="listbox" tabindex="0"
           :aria-label="t(selecting ? 'folders' : 'files')"
           :aria-activedescendant="cursor >= 0 ? id + '-' + cursor : undefined"
           @keydown="keydown">
        <div :style="{ height: list.getTotalSize() + 'px' }">
          <div v-for="{ row, item } in rows" :id="id + '-' + row.index" :key="item.name" role="option"
               class="columns entry" :class="{ folder: isFolder(item), active: cursor === row.index }"
               :style="{ height: row.size + 'px', transform: 'translateY(' + row.start + 'px)' }"
               :aria-selected="cursor === row.index" :aria-disabled="!isFolder(item) || !!item.error"
               :aria-posinset="row.index + 1" :aria-setsize="entries.length"
               @click="enter(item)">
            <div class="entry-name">
              <span class="entry-icon">
                <component :is="fileIcon(item)" class="file-icon" :size="21" :stroke-width="1.7" />
                <Link2 v-if="item.link" class="link-icon" :size="15" :aria-label="t('link')" />
              </span>
              <div class="entry-text">
                <bdi>{{ displayPath(item.name) }}</bdi>
                <small v-if="item.error" class="text-(--error)">{{ t('folderError.' + item.error) }}</small>
                <small v-else-if="item.link?.target" class="link">
                  <bdi>{{ displayPath(item.link.target) }}</bdi>
                </small>
              </div>
            </div>
            <template v-if="!selecting">
              <span class="size">{{ item.info?.kind === 'file' ? formatSize(item.info.size) : '' }}</span>
              <span class="modified">{{ item.info ? date.format(item.info.modified) : '' }}</span>
            </template>
            <LoaderCircle v-if="pending?.path === childOf(directory, item.name).path"
                          :size="17" class="animate-spin" />
            <ChevronRight v-else-if="isFolder(item) && !item.error" :size="17" aria-hidden="true" />
          </div>
        </div>
      </div>
    </template>
    <DirectoryNotice v-if="showNotice && (failure || (directory.listing.incomplete && entries.length))"
                     :failure="failure" @retry="emit('retry')" @close="showNotice = false" />
  </div>
</template>

<style scoped>
.directory-list {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}

.viewport {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  outline-offset: -2px;
}

.columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 90px 20px;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  font-size: 13px;
  color: var(--muted);
}

.headings {
  display: none;
  background: var(--soft);
  font-weight: 600;
  height: 38px;
}

.entry {
  position: absolute;
  inset: 0 0 auto;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 62%, transparent);
}

.entry-name, .link {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.entry-icon {
  position: relative;
  flex: none;
  color: var(--subtle);
}

.link-icon {
  position: absolute;
  right: -4px;
  bottom: -4px;
  background: var(--surface);
  color: var(--accent);
  border-radius: 50%;
}

.folder .file-icon {
  color: #4489d8;
  fill: #71aff4;
}

.entry-text {
  font-size: 15px;
  color: var(--ink);
  min-width: 0;
}

bdi {
  display: block;
  overflow-x: auto;
  white-space: pre;
  scrollbar-width: none;
}

.link {
  gap: 5px;
  color: var(--muted);
}

.entry:not([aria-disabled="true"]) {
  cursor: pointer;
  touch-action: manipulation;
}

@media (hover: hover) {
  .entry:hover {
    background: var(--soft);
  }
}

.entry.active {
  background: var(--selected);
}

.viewport:focus-visible {
  outline: 2px solid var(--accent);
}

.modified {
  display: none;
}

@media (min-width: 760px) {
  .columns {
    grid-template-columns: minmax(0, 1fr) 112px 190px 20px;
    padding: 0 22px;
  }
  .headings {
    display: grid;
  }
  .modified {
    display: block;
  }
}

.selecting .entry {
  grid-template-columns: minmax(0, 1fr) 20px;
  padding: 0 18px;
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
</style>
