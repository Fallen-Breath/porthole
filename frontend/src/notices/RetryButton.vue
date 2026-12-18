<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

defineProps<{ busy: boolean }>()
const { t } = useI18n()
</script>

<template>
  <button class="retry relative" :disabled="busy" :aria-busy="busy">
    <span :class="{ 'opacity-0': busy }">{{ t('common.retry') }}</span>
    <LoaderCircle v-if="busy" class="absolute animate-spin" :size="18" aria-hidden="true" />
  </button>
</template>
