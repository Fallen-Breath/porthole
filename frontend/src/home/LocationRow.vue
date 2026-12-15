<script setup lang="ts">
import { Folder, LoaderCircle } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath, type DirectoryFailure } from '../files/directory'
import type { Favorite } from '../api/locations'

const props = defineProps<{
  path: string
  favorite?: Favorite
  openedAt?: number
  opening?: string
  failure?: DirectoryFailure
}>()
const emit = defineEmits<{ open: [path: string]; cancel: [] }>()
const { t, locale } = useI18n()
const name = computed(() => props.favorite?.name || displayPath(props.path.split('/').pop() || '/'))
const busy = computed(() => props.opening === props.path)
const date = computed(() => props.openedAt && new Date(props.openedAt))
</script>

<template>
  <li class="location">
    <button class="open" :aria-label="busy ? t('stopLoading') : undefined"
            @click="busy ? emit('cancel') : emit('open', path)">
      <span class="symbol" :data-color="favorite?.color">
        <LoaderCircle v-if="busy" :size="23" class="animate-spin" />
        <Folder v-else :size="32" fill="currentColor" :stroke-width="1.3" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="title">
          <bdi>{{ name }}</bdi>
          <span v-if="failure?.target.root === path" class="failed" role="alert">
            {{ t('folderError.' + failure.error) }}
          </span>
          <time v-else-if="date" :datetime="date.toISOString()" :title="date.toLocaleString(locale)">
            {{ date.toLocaleString(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }}
          </time>
        </span>
        <bdi class="path">{{ displayPath(path) }}</bdi>
      </span>
    </button>
    <slot />
  </li>
</template>

<style scoped>
.location, .open, .title, .symbol {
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
  min-width: 0;
  flex: 1;
  gap: 14px;
  text-align: left;
  padding: 12px 8px 12px 14px;
  border-radius: 10px;
}

.symbol {
  justify-content: center;
  width: 32px;
  flex: none;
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

time, .failed {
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
  .open { gap: 10px; padding-left: 9px; }
  .symbol { width: 26px; }
  .title { font-size: 15px; gap: 2px 8px; }
  .path { font-size: 12px; }
}
</style>
