<script setup lang="ts">
import { CloudOff, LoaderCircle, TriangleAlert, X } from '@lucide/vue'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SessionNotice } from '../auth/session'

defineProps<{ reason: SessionNotice; busy: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()

// Recovery unmounts this component, so dismissal lasts for one outage.
const dismissed = ref(false)
</script>

<template>
  <div v-if="!dismissed" class="connection-notice">
    <component :is="reason === 'signOutFailed' ? TriangleAlert : CloudOff"
               class="shrink-0 text-(--warning)" :size="18" aria-hidden="true" />
    <span role="status">{{ t('auth.notice.' + reason) }}</span>
    <button class="retry relative" :disabled="busy" :aria-busy="busy" @click="emit('retry')">
      <span :class="{ 'opacity-0': busy }">{{ t('common.retry') }}</span>
      <LoaderCircle v-if="busy" class="absolute animate-spin" :size="18" />
    </button>
    <button class="notice-close" :aria-label="t('common.close')" @click="dismissed = true">
      <X :size="18" />
    </button>
  </div>
</template>

<style>
.connection-notice {
  position: fixed;
  z-index: 10;
  top: calc(env(safe-area-inset-top) + 6px);
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  width: max-content;
  max-width: calc(100% - 16px);
  padding: 1px 2px 1px 14px;
  background: color-mix(in srgb, var(--warning) 7%, var(--surface));
  color: var(--ink);
  border: 1px solid color-mix(in srgb, var(--warning) 48%, var(--surface));
  border-radius: 14px;
  box-shadow: 0 5px 18px #102e5526, 0 1px 4px #102e5514;
  font-size: 14px;
}

.connection-notice [role="status"] {
  margin-inline: 8px;
}

@media (width < 76rem) {
  /* Leave the header controls and the file browser's toolbar accessible. */
  .connection-notice {
    top: calc(env(safe-area-inset-top) + 68px);
  }

  .connection-notice:has(~ .browser) {
    top: calc(env(safe-area-inset-top) + 120px);
  }
}
</style>
