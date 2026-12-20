<script setup lang="ts">
import { LoaderCircle, RefreshCw, Star } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Favorites } from './locations'

const props = defineProps<{ path: string; favorites: Favorites; standalone?: boolean }>()
const { t } = useI18n()
const selected = computed(() => props.favorites.byPath.has(props.path))
const reloading = computed(() => !props.favorites.items && props.favorites.loading)
const saving = computed(() => {
  const change = props.favorites.saving
  return (change?.action === 'add' || change?.action === 'remove') && change.path === props.path
})
const busy = computed(() => saving.value || (props.standalone && reloading.value))
const label = computed(() => !props.favorites.items ? t('favorites.reload') :
  t(selected.value ? 'favorites.remove' : 'favorites.add'))
</script>

<template>
  <span v-if="!favorites.items && !favorites.loadFailed" class="panel-wait size-(--control-size) shrink-0">
    <LoaderCircle v-if="standalone" :size="17" class="animate-spin" aria-busy="true" />
  </span>
  <button v-else class="toolbar-button star" :aria-label="label" :title="label" :aria-pressed="selected"
          :aria-disabled="!!favorites.saving || reloading" :aria-busy="busy" @click="favorites.toggle(path)">
    <RefreshCw v-if="!favorites.items" :size="17" :class="{ 'animate-spin': busy }" />
    <Star v-else :size="19" :fill="selected ? 'currentColor' : 'none'" />
    <span v-if="saving" class="panel-wait progress" role="status">
      <LoaderCircle :size="19" class="animate-spin" />
      <span class="sr-only">{{ t('favorites.saving') }}</span>
    </span>
  </button>
</template>

<style scoped>
.star {
  position: relative;
}

.progress {
  position: absolute;
  inset: 4px;
  border-radius: 8px;
  background: var(--surface);
}

.star[aria-pressed="true"] {
  color: #e89816;
}

html[data-theme="dark"] .star[aria-pressed="true"] {
  color: #ffbf50;
}
</style>
