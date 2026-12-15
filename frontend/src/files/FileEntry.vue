<script setup lang="ts">
import {
  ArrowRight, ChevronRight, Ellipsis, File, FileCode, FileText, Folder, FolderOpen, Image, Link2, LoaderCircle,
} from '@lucide/vue'
import { computed, useTemplateRef, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from './directory'
import { isFolder, missingLinkTarget, modifiedDate, showHidden } from './display'
import type { FileRow, Part } from './rows'

const props = defineProps<{
  row: FileRow
  tree: boolean
  selecting?: boolean
  active: boolean
  selected: string
  busy: boolean
}>()
const emit = defineEmits<{ enter: []; select: [path: string]; actions: [part: Part] }>()
const { t } = useI18n()
const item = computed(() => props.row.item)
const link = computed(() => props.row.parts[0]!.item.link)
const folder = computed(() => isFolder(item.value) && !item.value.error)
const target = computed(() => props.row.parts.find(part => part.path === props.selected) ?? props.row)
const parts = useTemplateRef('parts')
watchPostEffect(onCleanup => {
  const label = parts.value
  if (!label || !props.active || !props.selected) return
  const segment = label.querySelector<HTMLElement>('.selected')
  if (!segment) return
  const resize = new ResizeObserver(() => {
    const left = segment.offsetLeft
    const right = left + segment.offsetWidth
    if (left < label.scrollLeft) label.scrollLeft = left
    else if (right > label.scrollLeft + label.clientWidth) label.scrollLeft = right - label.clientWidth
  })
  resize.observe(label)
  onCleanup(() => resize.disconnect())
})
const icon = computed(() => {
  if (isFolder(item.value)) return props.row.expanded ? FolderOpen : Folder
  if (/\.(png|svg|webp|gif|jpe?g)$/i.test(item.value.name)) return Image
  if (/\.(json|toml|vue|[jt]sx?|go|java|py|rs|c(pp)?|css|html|sh)$/i.test(item.value.name)) return FileCode
  return item.value.info?.kind === 'file' ? FileText : File
})

function formatSize(n: number) {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(n, 1)) / 10))
  return Number((n / 1024 ** i).toFixed(1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
}

function contextMenu(event: MouseEvent) {
  if (props.selecting) return
  event.preventDefault()
  emit('actions', target.value)
}
</script>

<template>
  <div class="entry" :class="{ selecting, active, tree, folder: isFolder(item) }" :role="tree ? 'treeitem' : 'option'"
       :aria-selected="active" :aria-expanded="tree && folder ? row.expanded : undefined"
       :aria-level="tree ? row.level : undefined" :aria-posinset="row.position" :aria-setsize="row.siblings"
       :aria-busy="busy || undefined" :aria-disabled="selecting && !folder"
       @click="emit('enter')" @contextmenu="contextMenu">
    <div class="entry-name" :style="{ '--depth': row.level - 1 }">
      <span v-if="tree" class="toggle">
        <LoaderCircle v-if="busy" :size="16" class="animate-spin" />
        <ChevronRight v-else-if="folder" :size="16" :class="{ expanded: row.expanded }" />
      </span>
      <span class="entry-icon">
        <component :is="icon" class="file-icon" :size="20" :stroke-width="1.7" />
        <Link2 v-if="link" class="link-icon" :size="15" :aria-label="t('link')" />
      </span>
      <div class="entry-text">
        <div v-if="row.parts.length > 1" ref="parts" class="parts">
          <template v-for="(part, index) in row.parts" :key="part.path">
            <span v-if="index" aria-hidden="true">/</span>
            <button tabindex="-1" :class="{ selected: selected === part.path }"
                    @click.stop="emit('select', part.path)" @contextmenu.prevent.stop="emit('actions', part)">
              <bdi>{{ displayPath(part.item.name) }}</bdi>
            </button>
          </template>
        </div>
        <bdi v-else>{{ displayPath(item.name) }}</bdi>
        <small v-if="missingLinkTarget(item)" class="status">{{ t('targetMissing') }}</small>
        <small v-else-if="item.error" class="status error">{{ t('folderError.' + item.error) }}</small>
        <button v-else-if="row.status === 'onlyHidden'" class="status reveal" @click.stop="showHidden = true">
          {{ t('showHidden') }}
        </button>
        <small v-else-if="row.status" class="status">{{ t(row.status) }}</small>
        <small v-if="link?.target" class="target" :title="displayPath(link.target)">
          <ArrowRight :size="14" class="shrink-0" :aria-label="t('linkTarget')" />
          <span class="destination"><bdi>{{ displayPath(link.target) }}</bdi></span>
        </small>
      </div>
    </div>
    <template v-if="!selecting">
      <span class="size">{{ item.info?.kind === 'file' ? formatSize(item.info.size) : '' }}</span>
      <span class="modified">{{ item.info ? modifiedDate.format(item.info.modified) : '' }}</span>
    </template>
    <LoaderCircle v-if="busy && !tree" :size="17" class="animate-spin" />
    <button v-else-if="!selecting" class="toolbar-button" :title="t('moreActions')" tabindex="-1"
            :aria-label="t('moreActions') + ' ' + displayPath(target.item.name)" @click.stop="emit('actions', target)">
      <Ellipsis :size="18" />
    </button>
    <ChevronRight v-else-if="folder" :size="17" aria-hidden="true" />
  </div>
</template>

<style scoped>
.entry {
  display: grid;
  grid-template-columns: var(--file-columns, minmax(0, 1fr) 76px 44px);
  align-items: center;
  gap: 10px;
  padding: var(--file-padding, 0 6px 0 14px);
  font-size: 13px;
  color: var(--muted);
  position: absolute;
  inset: 0 0 auto;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 62%, transparent);
}

.entry-name {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.entry.tree {
  border-color: transparent;
}

.tree .entry-name {
  padding-left: min(calc(var(--depth) * 18px), 32%);
  gap: 8px;
}

.entry-icon, .toggle {
  position: relative;
  flex: none;
  color: var(--subtle);
}

.toggle {
  width: 16px;
}

.expanded {
  transform: rotate(90deg);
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
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  font-size: 15px;
  color: var(--ink);
  min-width: 0;
}

.entry-text > bdi, .status, .parts, .selecting .destination {
  display: block;
  overflow-x: auto;
  white-space: pre;
  scrollbar-width: none;
}

.status, .target, .parts span {
  color: var(--muted);
}

.status {
  grid-column: 1 / -1;
}

.error {
  color: var(--error);
}

.target {
  display: flex;
  align-items: center;
  gap: 5px;
  overflow: hidden;
}

.destination {
  overflow: hidden;
  white-space: pre;
}

/* Keep the destination name visible even after a long run of ../ components. */
.entry:not(.selecting) .destination {
  direction: rtl;
  text-align: left;
  text-overflow: ellipsis;
}

.status + .target {
  display: none;
}

.parts {
  position: relative;
  display: flex;
  align-items: center;
}

.parts button {
  flex: none;
  padding: 10px 3px;
}

.parts:has(~ .status) button {
  padding-block: 1px;
}

.parts button.selected {
  color: var(--accent);
  font-weight: 650;
}

.reveal {
  justify-self: start;
  color: var(--accent);
  font-size: 13px;
}

.entry:not([aria-disabled="true"]) {
  cursor: pointer;
  touch-action: manipulation;
}

@media (hover: hover) {
  .entry:hover { background: var(--soft); }
  .parts button:hover, .reveal:hover { text-decoration: underline; }
}

.entry.active {
  background: var(--selected);
}

.modified {
  display: none;
}

@media (min-width: 760px) {
  .modified { display: block; }

  .entry:not(.selecting) .entry-text:has(.target) {
    grid-template-columns: minmax(0, max-content) minmax(0, 1fr);
    column-gap: 7px;
  }

  .entry:not(.selecting) .target {
    display: flex;
    grid-column: 2;
    grid-row: 1;
  }
}

@media (max-width: 759px) {
  .tree .entry-name {
    padding-left: min(calc(var(--depth) * 12px), calc(20px + var(--depth) * 4px), 20%);
  }

  .parts:has(~ .target) button {
    padding-block: 1px;
  }

  .entry.tree {
    grid-template-columns: minmax(0, 1fr) 44px;
    padding-left: 10px;
    gap: 4px;
  }

  .tree .size { display: none; }
}

.selecting {
  grid-template-columns: minmax(0, 1fr) 20px;
  padding: 0 18px;
}
</style>
