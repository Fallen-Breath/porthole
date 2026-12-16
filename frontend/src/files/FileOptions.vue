<script setup lang="ts">
import { ArrowDown, ArrowUp, List, ListTree, SlidersHorizontal } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { compact, descending, foldersFirst, showHidden, sortBy, sortFields, view } from './display'

const { t } = useI18n()
</script>

<template>
  <PopoverRoot>
    <PopoverTrigger class="toolbar-button" :title="t('viewOptions')" :aria-label="t('viewOptions')">
      <SlidersHorizontal :size="18" />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent class="file-options density-aware" align="end" :side-offset="5" :collision-padding="8"
                      :aria-label="t('viewOptions')">
        <div class="choices">
          <label><input v-model="view" type="radio" value="tree"><ListTree :size="17" />{{ t('fileTree') }}</label>
          <label><input v-model="view" type="radio" value="list"><List :size="17" />{{ t('fileList') }}</label>
        </div>
        <div class="sort-title">
          {{ t('sortBy') }}
          <button @click="descending = !descending">
            <component :is="descending ? ArrowDown : ArrowUp" :size="16" />
            {{ t(descending ? 'descending' : 'ascending') }}
          </button>
        </div>
        <div class="choices">
          <label v-for="key in sortFields" :key="key">
            <input v-model="sortBy" type="radio" :value="key">{{ t(key) }}
          </label>
        </div>
        <label>{{ t('foldersFirst') }}<input v-model="foldersFirst" type="checkbox"></label>
        <label>{{ t('showHidden') }}<input v-model="showHidden" type="checkbox"></label>
        <label v-if="view === 'tree'">{{ t('compactFolders') }}<input v-model="compact" type="checkbox"></label>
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

label, button, .sort-title {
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

.choices {
  display: flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--soft);
}

.choices + label {
  margin-top: 6px;
}

.choices label {
  position: relative;
  flex: 1;
  justify-content: center;
  border-radius: 8px;
  min-height: max(30px, var(--control-size) - 6px);
  color: var(--muted);
}

input[type="radio"] {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
  opacity: 0;
}

.choices label:has(:checked) {
  color: var(--accent);
  font-weight: 600;
  background: var(--surface);
  box-shadow: 0 1px 4px rgb(10 32 69 / 16%);
}

.choices label:has(:focus-visible) {
  outline: 2px solid var(--accent);
}

input[type="checkbox"] {
  width: 17px;
  height: 17px;
  accent-color: var(--accent);
}
</style>
