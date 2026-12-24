<script setup lang="ts">
import { X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from '../files/directory'
import { initialPreferences, type PathFilters, type SearchPreferences } from './search'

const props = defineProps<{ preferences: SearchPreferences; filters?: PathFilters }>()
const { t } = useI18n()
const patterns = ['include', 'exclude'] as const

function reset() {
  if (!props.filters) return
  props.filters.subdir = ''
  props.filters.include = ''
  props.filters.exclude = ''
  Object.assign(props.preferences, initialPreferences)
}
</script>

<template>
  <section class="scope" :aria-label="t('search.scope')">
    <div v-if="filters" class="paths" autocapitalize="off" spellcheck="false">
      <!-- A single-line input strips line breaks. Keep the actual folder separate from its escaped label. -->
      <div v-if="/[\r\n]/.test(filters.subdir)" class="subdir">
        {{ t('search.subdir') }}
        <div class="flex min-w-0 items-center">
          <input readonly :value="displayPath(filters.subdir)" :aria-label="t('search.subdir')">
          <button class="toolbar-button" :aria-label="t('search.clearSubdir')" :title="t('search.clearSubdir')"
                  @click="filters.subdir = ''"><X :size="17" /></button>
        </div>
      </div>
      <label v-else>
        {{ t('search.subdir') }}
        <input v-model="filters.subdir" autocomplete="off" :placeholder="t('search.example', { value: 'docs/images' })">
      </label>
      <label v-for="key in patterns" :key="key">
        {{ t('search.' + key) }}
        <textarea v-model="filters[key]" rows="1" autocomplete="off"
                  :placeholder="t('search.example', { value: key === 'include' ? '*.txt' : '**/backup/**' })" />
      </label>
    </div>
    <div class="preferences">
      <label>
        <input v-model="preferences.includeHidden" type="checkbox">
        {{ t('search.hidden') }}
      </label>
      <label>
        <input v-model="preferences.useGitignore" type="checkbox">
        {{ t('search.useGitignore') }}
      </label>
    </div>
    <button v-if="filters" @click="reset">{{ t('search.reset') }}</button>
  </section>
</template>

<style scoped>
.scope {
  font-size: 14px;
}

.paths {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 8px 12px;
  margin-bottom: 6px;
}
.paths label, .subdir {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: baseline;
  color: var(--muted);
}
.paths input, textarea {
  width: 100%;
  min-width: 0;
  min-height: 40px;
  padding: 7px 9px;
  border: 1px solid var(--input-border);
  border-radius: 8px;
  color: var(--ink);
  font-size: 16px;
  line-height: 24px;
}
textarea { field-sizing: content; max-height: 110px; resize: vertical; }
.paths ::placeholder { color: transparent; }
.paths :focus::placeholder { color: var(--subtle); }
.paths input:focus, textarea:focus { outline: none; border-color: var(--accent); }
.preferences {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  column-gap: 14px;
}
.preferences label, button {
  display: flex;
  gap: 7px;
  align-items: center;
  min-height: var(--control-size);
}
.preferences label { cursor: pointer; }
input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--accent); }
button { color: var(--accent); font-weight: 500; }
[data-density="compact"] .paths :is(input, textarea) {
  min-height: 34px;
  font-size: 14px;
  padding-block: 5px;
  line-height: 22px;
}
</style>
