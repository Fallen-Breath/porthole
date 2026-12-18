<script setup lang="ts">
import { ArrowDown, ArrowUp, List, ListTree, SlidersHorizontal } from '@lucide/vue'
import { PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { PopoverContent } from '../overlays'
import { compact, descending, foldersFirst, showHidden, sortBy, sortFields, view } from './listing'

const { t } = useI18n()
</script>

<template>
  <PopoverRoot>
    <PopoverTrigger class="toolbar-button" :title="t('files.options.title')" :aria-label="t('files.options.title')">
      <SlidersHorizontal :size="18" />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent class="file-options density-aware" align="end" :side-offset="5" :collision-padding="8"
                      :aria-label="t('files.options.title')">
        <div class="segmented-control">
          <label><input v-model="view" type="radio" value="tree"><ListTree :size="17" />{{ t('files.tree') }}</label>
          <label><input v-model="view" type="radio" value="list"><List :size="17" />{{ t('files.list') }}</label>
        </div>
        <div class="sort-title">
          {{ t('files.options.sortBy') }}
          <button @click="descending = !descending">
            <component :is="descending ? ArrowDown : ArrowUp" :size="16" />
            {{ t(descending ? 'files.options.descending' : 'files.options.ascending') }}
          </button>
        </div>
        <div class="segmented-control">
          <label v-for="key in sortFields" :key="key">
            <input v-model="sortBy" type="radio" :value="key">{{ t('files.fields.' + key) }}
          </label>
        </div>
        <label>{{ t('files.options.foldersFirst') }}<input v-model="foldersFirst" type="checkbox"></label>
        <label>{{ t('files.options.showHidden') }}<input v-model="showHidden" type="checkbox"></label>
        <label v-if="view === 'tree'">
          {{ t('files.options.compactFolders') }}<input v-model="compact" type="checkbox">
        </label>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style scoped>
:global(.file-options) {
  z-index: 12;
  width: min(284px, 100vw - 16px);
  max-height: var(--reka-popover-content-available-height);
  overflow-y: auto;
  padding: 12px 14px 6px;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--surface);
  box-shadow: 0 8px 28px rgb(10 32 69 / 16%);
  font-size: 14px;
  color: var(--ink);
}

.file-options > label, button, .sort-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: var(--control-size);
  cursor: pointer;
}

.sort-title {
  margin-top: 6px;
  cursor: auto;
  color: var(--muted);
}

.sort-title button, button[data-state="open"] {
  color: var(--accent);
  font-weight: 600;
}

.segmented-control + label {
  margin-top: 6px;
}

input[type="checkbox"] {
  width: 17px;
  height: 17px;
  accent-color: var(--accent);
}
</style>
