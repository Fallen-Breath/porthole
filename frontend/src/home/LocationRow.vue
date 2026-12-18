<script setup lang="ts">
import { Folder, LoaderCircle } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath, type DirectoryFailure } from '../files/directory'
import type { Favorite } from '../api/locations'

const props = defineProps<{
  path: string
  favorite?: Favorite
  current?: boolean
  opening?: string
  failure?: DirectoryFailure
}>()
const emit = defineEmits<{ open: [path: string]; cancel: [] }>()
const { t } = useI18n()
const name = computed(() => props.favorite?.name || displayPath(props.path.split('/').pop() || '/'))
const busy = computed(() => props.opening === props.path)
</script>

<template>
  <li class="location">
    <button class="open" :aria-label="busy ? t('files.stopLoading') : undefined" :aria-current="current || undefined"
            @click="busy ? emit('cancel') : emit('open', path)">
      <span class="symbol" :data-color="favorite?.color">
        <LoaderCircle v-if="busy" :size="23" class="animate-spin" />
        <Folder v-else :size="32" fill="currentColor" :stroke-width="1.3" />
      </span>
      <span class="title">
        <bdi>{{ name }}</bdi>
        <span v-if="failure?.target.root === path" class="failed" role="alert">
          {{ t('files.error.' + failure.error) }}
        </span>
        <slot v-else name="time" />
      </span>
      <bdi class="path">{{ displayPath(path) }}</bdi>
    </button>
    <div v-if="$slots.default" class="actions"><slot /></div>
  </li>
</template>

<style scoped>
.location, .actions, .title, .symbol {
  display: flex;
  align-items: center;
}

.location {
  padding: 3px 6px;
}

.location + .location {
  border-top: 1px solid var(--border);
}

.open {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  min-width: 0;
  flex: 1;
  column-gap: 14px;
  text-align: left;
  padding: var(--row-padding) 8px var(--row-padding) 14px;
  border-radius: 10px;
}

.symbol {
  grid-row: 1 / 3;
  justify-content: center;
  width: 32px;
  color: var(--folder-color, var(--subtle));
}

.title {
  gap: 6px 12px;
  justify-content: space-between;
  flex-wrap: wrap;
  font-size: 16px;
  font-weight: 660;
  line-height: 1.4;
}

bdi {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

:slotted(time), .failed {
  font-size: 12px;
  font-weight: 450;
  color: var(--muted);
}

.failed {
  color: var(--error);
}

.path {
  display: block;
  margin-top: 4px;
  color: var(--muted);
  font: 12.5px/1.5 ui-monospace, monospace;
}

@media (hover: hover) {
  .open:hover {
    color: var(--accent);
    background: var(--soft);
  }
}

@media (max-width: 500px) {
  .location { padding-inline: 3px; }
  .open { column-gap: 10px; padding-left: 9px; }
  .symbol { width: 26px; }
  .title { font-size: 15px; gap: 2px 8px; }
  .path { font-size: 12px; }
}

/* In narrow home lists the path spans the row below the name and actions. */
@container locations (width < 400px) {
  .location {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    column-gap: 10px;
  }

  .open {
    grid-area: 1 / 1 / 3 / -1;
    grid-template: subgrid / subgrid;
    column-gap: inherit;
    padding: 0 9px var(--row-padding);
  }

  .symbol { grid-row: 1; }
  .title { padding-block: 5px; }
  .actions { grid-area: 1 / 3; }
  .path { grid-column: 1 / -1; margin-top: 0; }
}

.location.shortcut {
  padding: 0;
  border: none;
}

.shortcut .open {
  padding: calc(var(--row-padding) - 2px) 10px;
  column-gap: 12px;
}

.shortcut .symbol, .shortcut .symbol svg { width: 18px; height: 18px; }
.shortcut .title { font-size: 14px; font-weight: 500; }
.shortcut .path { margin-top: 0; font-family: inherit; font-size: 12px; }
.open[aria-current] {
  color: var(--accent);
  background: var(--selected);
}

.open[aria-current] .title { font-weight: 650; }
</style>
