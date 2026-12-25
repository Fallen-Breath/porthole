<script setup lang="ts">
import { ArrowDown, ArrowUp } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DirectoryEntry } from '../api/directory'
import type { Directory } from '../files/directory'
import { fileIcon, formatSize } from '../files/display'
import { descending, sortBy, sortFields, view } from '../files/listing'
import { fileRows } from '../files/rows'
import CheckSetting from './CheckSetting.vue'
import ListPreview from './ListPreview.vue'
import ListViewSetting from './ListViewSetting.vue'
import SettingName from './SettingName.vue'
import { settings } from './settings'

const { t, locale } = useI18n()
const { files } = settings

function entry(name: string, hour: number, size?: number): DirectoryEntry {
  const modified = new Date(2026, 0, 1, hour).getTime()
  return { name, info: { kind: size === undefined ? 'directory' : 'file', size: size ?? 0, modified } }
}

function folder(path: string, ...entries: DirectoryEntry[]): Directory {
  return { root: '/', path, listing: { entries, incomplete: false } }
}

const sample = folder('', entry('src', 10), entry('.gitignore', 12, 98), entry('main.go', 14, 2860), entry('README.md', 9, 840))
const branches = new Map([
  ['src', folder('src', entry('api', 10))],
  ['src/api', folder('src/api', entry('handler.go', 10, 4310))],
])
const rows = computed(() => fileRows(sample, view.value === 'tree' ? branches : undefined).rows)
const time = computed(() => new Intl.DateTimeFormat(locale.value, { timeStyle: 'short' }))
</script>

<template>
  <ListViewSetting :item="files.view" />
  <div class="sort" role="group">
    <h4><SettingName :item="files.sort" /></h4>
    <div class="segmented-control" role="radiogroup" :aria-label="files.sort.title">
      <label v-for="key in sortFields" :key="key">
        <input v-model="sortBy" type="radio" name="sort" :value="key">{{ t('files.fields.' + key) }}
      </label>
    </div>
    <button class="toolbar-button" @click="descending = !descending">
      <component :is="descending ? ArrowDown : ArrowUp" :size="16" />
      {{ t(descending ? 'files.options.descending' : 'files.options.ascending') }}
    </button>
  </div>
  <CheckSetting :item="files.foldersFirst" />
  <CheckSetting :item="files.showHidden" />
  <CheckSetting :item="files.compact" />
  <ListPreview>
    <li v-for="row in rows" :key="row.path" :style="{ marginLeft: (row.level - 1) * 18 + 'px' }">
      <component :is="fileIcon(row.item, row.expanded)" :size="16" />
      {{ row.parts.map(part => part.item.name).join('/') }}
      <span v-if="row.item.info" class="ml-auto text-sm text-(--muted)">
        <template v-if="sortBy === 'modified'">{{ time.format(row.item.info.modified) }}</template>
        <template v-else-if="row.item.info.kind === 'file'">{{ formatSize(row.item.info.size) }}</template>
      </span>
    </li>
  </ListPreview>
</template>

<style scoped>
.sort {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  gap: 10px;
  padding-block: 14px;
  border-block: 1px solid var(--border);
}

h4 { font-weight: 600; }
.segmented-control { font-size: 14px; }
.segmented-control label { min-width: 76px; }
.sort button { border: 1px solid var(--input-border); color: var(--accent); }

@media (max-width: 36rem) {
  .sort { grid-template-columns: 1fr auto; }
  .segmented-control { grid-area: 2 / 1 / 3 / -1; }
}
</style>
