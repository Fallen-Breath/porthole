<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

defineProps<{ failed: boolean }>()
const { t } = useI18n()

function reloadPage() {
  window.location.reload()
}
</script>

<template>
  <div v-if="failed" class="folder-error m-auto justify-center text-center">
    <span role="alert">{{ t('reader.loadFailed') }}</span>
    <button @click="reloadPage">{{ t('reader.reloadPage') }}</button>
  </div>
  <div v-else class="panel-wait m-auto" aria-busy="true">
    <LoaderCircle class="animate-spin" :size="20" />
  </div>
</template>
