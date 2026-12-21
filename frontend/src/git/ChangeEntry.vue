<script setup lang="ts">
import { ChevronRight, Folder, FolderGit2, FolderOpen } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from '../files/directory'
import { fileIcon } from '../files/display'
import { compactDensity } from '../preferences'
import { scrollPath } from '../scroll'
import { changeMarks, diffScope, type ChangeRow } from './changeRows'

const props = defineProps<{ row: ChangeRow; flat: boolean; active: boolean; trusted: boolean }>()
const { t } = useI18n()
const file = computed(() => props.row.change)
const module = computed(() => file.value?.submodule)
const disabled = computed(() => !!file.value && (!props.trusted || !(file.value.conflict || diffScope(props.row))))
const directory = computed(() => props.row.path.slice(0, -props.row.name.length))
const original = computed(() => {
  const c = file.value
  if (!c?.original || props.flat) return c?.original
  return c.original.startsWith(directory.value) ? c.original.slice(directory.value.length) : c.original
})
const title = computed(() => {
  const path = displayPath(props.row.path)
  return file.value?.original ? displayPath(file.value.original) + ' → ' + path : path
})
</script>

<template>
  <div class="row" :class="{ dense: compactDensity, group: !row.path, flat }" role="treeitem"
       :aria-selected="active" :aria-disabled="disabled || undefined" :aria-expanded="row.expanded"
       :aria-level="row.depth + (row.group === 'all' || !row.path ? 1 : 2)"
       :style="{ '--depth': row.depth }" :title="title || undefined">
    <template v-if="!file">
      <ChevronRight :size="15" :class="{ expanded: row.expanded }" />
      <component v-if="row.path" :is="row.expanded ? FolderOpen : Folder" class="folder" :size="18" />
      <span class="label" @scroll="scrollPath"><bdi>{{ row.path ? displayPath(row.name) : t('git.' + row.group) }}</bdi></span>
      <span class="count">{{ row.count }}</span>
    </template>
    <template v-else>
      <component :is="module || row.group === 'untrackedFolders' ? FolderGit2 : fileIcon(row.name)" class="file" :size="18" />
      <span v-if="original" class="old" @scroll="scrollPath"><bdi>{{ displayPath(original) }}</bdi></span>
      <span v-if="original" aria-hidden="true">→</span>
      <span class="label" @scroll="scrollPath">
        <bdi><span v-if="flat" class="directory">{{ displayPath(directory) }}</span>{{ displayPath(row.name) }}</bdi>
      </span>
      <span class="grow" />
      <span v-if="module" class="module">
        <code v-if="row.group === 'unstaged'">{{ module.index?.slice(0, 8) }}</code>
        <code v-else>{{ module.head?.slice(0, 8) || '–' }}<template v-if="file.staged"> → {{ module.index?.slice(0, 8) || '–' }}</template></code>
        {{ t('git.module.' + module.checkout) }}
      </span>
      <span v-for="mark in changeMarks(file)" :key="mark" class="git-mark" :data-kind="mark" role="img"
            :aria-label="t('git.kind.' + mark)" :title="t('git.kind.' + mark)">{{ mark }}</span>
    </template>
  </div>
</template>

<style scoped>
.row {
  position: absolute;
  inset: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 16px 0 calc(12px + min(var(--depth) * 12px, 12cqi));
  color: var(--muted);
  cursor: pointer;
  touch-action: manipulation;
}
.row[aria-disabled] { cursor: default; }
svg { flex: none; }
.expanded { transform: rotate(90deg); }
.folder { color: #4489d8; fill: #71aff4; }
.file { color: var(--subtle); margin-left: 22px; }
.flat .file { margin-left: 4px; }
.directory { color: var(--muted); }
.label, .old, .module {
  overflow-x: auto;
  scrollbar-width: none;
}
.label, .old { white-space: pre; direction: rtl; text-align: left; }
.label:not(.panned), .old:not(.panned) { text-overflow: ellipsis; }
.label { color: var(--ink); font-size: 15px; }
.dense .label { font-size: 14px; }
.group .label, .count { font-size: 13px; color: var(--muted); font-weight: 620; }
.count { font-size: 12px; font-variant-numeric: tabular-nums; }
.old { max-width: 34%; font-size: 13px; }
.module { max-width: 58%; white-space: nowrap; font-size: 12px; }
.module code { display: block; }
.git-mark + .git-mark { margin-left: -4px; }
@media (hover: hover) {
  .row:not([aria-disabled]):hover { background: var(--soft); }
}
.row[aria-selected="true"] { background: var(--selected); }
</style>
