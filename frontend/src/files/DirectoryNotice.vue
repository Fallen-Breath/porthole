<script setup lang="ts">
import { TriangleAlert, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { absolutePath, displayPath, type DirectoryFailure } from './directory'

defineProps<{ failure?: DirectoryFailure }>()
const emit = defineEmits<{ retry: []; close: [] }>()
const { t } = useI18n()
</script>

<template>
  <div class="notice">
    <TriangleAlert class="shrink-0 text-[#ffd79a]" :size="18" aria-hidden="true" />
    <div class="min-w-0" :role="failure ? 'alert' : 'status'">
      <template v-if="!failure">{{ t('incomplete') }}</template>
      <template v-else-if="failure.action === 'refresh' && ['connection', 'unavailable'].includes(failure.error)">
        {{ t('refreshFailed') }}
      </template>
      <template v-else-if="failure.action === 'up' && failure.error === 'permissionDenied'">
        {{ t('deniedParent') }}
      </template>
      <i18n-t v-else-if="failure.action === 'navigate' && failure.error === 'permissionDenied'"
              keypath="deniedFolder" scope="global">
        <template #name><bdi>{{ displayPath(absolutePath(failure.target).split('/').pop() || '/') }}</bdi></template>
      </i18n-t>
      <template v-else>{{ t('folderError.' + failure.error) }}</template>
    </div>
    <button v-if="failure" class="retry" @click="emit('retry')">{{ t('retry') }}</button>
    <button :aria-label="t('close')" @click="emit('close')"><X :size="18" /></button>
  </div>
</template>

<style scoped>
.notice {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  width: max-content;
  max-width: min(440px, 100% - 24px);
  padding: 4px 4px 4px 16px;
  border: 1px solid #405676;
  border-radius: 14px;
  background: #233957;
  box-shadow: 0 6px 20px #07183230;
  color: #f9fbff;
  font-size: 14px;
}

html[data-theme="dark"] .notice {
  background: #304969;
  border-color: #6884a7;
}

bdi {
  display: inline-block;
  max-width: 100%;
  vertical-align: bottom;
  overflow-x: auto;
  scrollbar-width: none;
  white-space: pre;
  font-weight: 650;
}

button {
  flex: none;
  display: grid;
  place-content: center;
  min-width: 44px;
  min-height: 44px;
  border-radius: 8px;
}

button:hover {
  background: #ffffff18;
}

button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
}

.retry {
  color: #bcdcff;
  font-weight: 650;
  padding-inline: 4px;
}
</style>
