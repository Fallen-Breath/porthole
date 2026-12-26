<script setup lang="ts">
import { ChevronDown } from '@lucide/vue'
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { languageName, languageSource } from '../preferences/associations'
import type LanguagePanel from './LanguagePanel.vue'
import ReaderTool from './ReaderTool.vue'
import { views } from './loadViews'
import type { LanguageMode } from './syntax'

defineProps<{ mode: LanguageMode; wide: boolean }>()
const { t } = useI18n()
const panel = useTemplateRef<InstanceType<typeof LanguagePanel>>('panel')
</script>

<template>
  <ReaderTool :wide align="end" :aria-describedby="undefined" :on-back="panel?.back">
    <template #trigger>
      <button class="toolbar-button mode-button" :title="languageSource(mode)"
              :aria-label="t('reader.info.languageMode') + ' ' + languageName(mode.language)">
        <span>{{ languageName(mode.language) }}</span><ChevronDown :size="13" />
      </button>
    </template>
    <template #default="{ popover, close }">
      <component v-if="views" :is="views.LanguagePanel" ref="panel" :popover :file="mode" @close="close" />
    </template>
  </ReaderTool>
</template>

<style scoped>
.mode-button { color: var(--accent); font-size: 13px; align-items: center; gap: 4px; max-width: 170px; }
.mode-button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mode-button svg { flex: none; }
@container (width < 610px) {
  .mode-button { display: none; }
}
</style>
