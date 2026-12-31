<script setup lang="ts">
import { X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

defineProps<{ message: string; jump?: boolean }>()
const emit = defineEmits<{ proceed: []; cancel: [] }>()
const { t } = useI18n()
</script>

<template>
  <div class="scan-notice notice-card" role="status">
    <div class="message">
      <strong>{{ t(message) }}</strong>
      {{ t('reader.segment.scan.reason') }}
    </div>
    <button class="retry" @click="emit('proceed')">
      {{ t(jump ? 'reader.segment.continueJump' : 'reader.segment.continue') }}
    </button>
    <button class="notice-close" :aria-label="t('common.cancel')" :title="t('common.cancel')" @click="emit('cancel')">
      <X :size="18" />
    </button>
  </div>
</template>

<style scoped>
.scan-notice {
  width: min(440px, 100% - 24px);
  max-height: calc(100% - 24px);
  overflow-y: auto;
  padding-block: 10px;
}
.message { min-width: 0; padding-right: 8px; color: var(--muted); line-height: 1.55; overflow-wrap: anywhere; }
strong { display: block; color: var(--ink); font-weight: 650; margin-bottom: 3px; }
</style>
