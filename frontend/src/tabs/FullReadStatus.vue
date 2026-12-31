<script setup lang="ts">
import { LoaderCircle, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { fullReadLimit } from '../api/file'
import { formatSize } from '../files/display'
import { fileError, type Source } from '../reader/reader'

defineProps<{ progress?: number | null; error?: Source['refreshError'] }>()
const emit = defineEmits<{ cancel: []; retry: []; segments: []; close: [] }>()
const { t } = useI18n()
</script>

<template>
  <div v-if="progress !== undefined" class="full-read pending density-aware" role="status">
    <LoaderCircle v-if="progress === null" class="animate-spin" :size="18" />
    <svg v-else class="meter" aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
      <circle cx="10" cy="10" r="8" stroke="var(--border)" />
      <circle cx="10" cy="10" r="8" pathLength="100" stroke="var(--accent)" stroke-linecap="round"
              :stroke-dasharray="progress + ' 100'" transform="rotate(-90 10 10)" />
    </svg>
    <span>{{ t('reader.full.reading') }}</span>
    <span class="amount">{{ progress === null ? '' : progress + '%' }}</span>
    <button @click="emit('cancel')">{{ t('common.cancel') }}</button>
  </div>
  <div v-else-if="error" class="full-read issue density-aware" role="status">
    <template v-if="error === 'tooLarge'">
      <span>{{ t('reader.full.tooLarge', { size: formatSize(fullReadLimit) }) }}</span>
      <button @click="emit('segments')">{{ t('reader.full.segments') }}</button>
    </template>
    <template v-else>
      <span>{{ t(fileError(error)) }}</span>
      <button @click="emit('retry')">{{ t('common.retry') }}</button>
    </template>
    <button class="close" :aria-label="t('common.close')" @click="emit('close')"><X :size="16" /></button>
  </div>
</template>

<style scoped>
.full-read {
  position: absolute;
  margin: auto;
  inset-inline: 8px;
  bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  width: max-content;
  max-width: calc(100% - 16px);
  padding: 0 8px 0 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--notice-bg);
  box-shadow: var(--shadow);
  font-size: 14px;
  color: var(--ink);
  user-select: none;
  -webkit-user-select: none;
  line-height: 1.42;
}
.pending { animation: appear .26s step-end; }
@keyframes appear { from { visibility: hidden; } }
.full-read button {
  color: var(--accent);
  font-weight: 550;
  min-height: var(--control-size);
  padding: 0 4px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
}
.amount {
  flex: none;
  font-variant-numeric: tabular-nums;
  min-width: 3.6ch;
  text-align: end;
  color: var(--muted);
  font-size: 13px;
}
.meter { flex: none; stroke-width: 2.25; fill: none; }
.issue { flex-wrap: wrap; row-gap: 0; padding-block: 2px; }
.issue span { flex: 1 0 auto; max-width: 100%; overflow-wrap: anywhere; }
.issue .close { color: var(--muted); margin-inline: auto -4px; min-width: 28px; }
@media (hover: hover) {
  .full-read button:hover { color: var(--hover); text-decoration: underline; text-underline-offset: 3px; }
}
</style>
