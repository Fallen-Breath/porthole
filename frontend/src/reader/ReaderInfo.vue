<script setup lang="ts">
import { ChevronRight, Info, X } from '@lucide/vue'
import { DialogClose, DialogDescription, DialogTitle } from 'reka-ui'
import { ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { languageName, languageSource } from '../preferences/associations'
import type LanguagePanel from './LanguagePanel.vue'
import ReaderTool from './ReaderTool.vue'
import { views } from './loadViews'
import type { LanguageMode } from './syntax'

defineProps<{ name: string; directory: string; wide: boolean; disabled?: boolean; mode?: LanguageMode }>()
const { t } = useI18n()
const picking = ref(false)
const panel = useTemplateRef<InstanceType<typeof LanguagePanel>>('panel')
</script>

<template>
  <ReaderTool :wide align="end" :on-back="panel?.back">
    <template #trigger>
      <button class="toolbar-button" :disabled="disabled" :title="t('reader.info.title')" :aria-label="t('reader.info.title')"
              @click="picking = false">
        <Info :size="18" />
      </button>
    </template>
    <template #default="{ popover, close }">
      <section :class="picking && mode ? 'info-picker' : 'file-info'">
        <component v-if="picking && mode && views" :is="views.LanguagePanel" ref="panel" :popover :file="mode"
                   from-info @back="picking = false" @close="close" />
        <template v-else>
          <header>
            <component :is="popover ? 'h2' : DialogTitle"><bdi>{{ name }}</bdi></component>
            <DialogClose v-if="!popover" class="toolbar-button" :aria-label="t('common.close')"><X :size="19" /></DialogClose>
          </header>
          <component :is="popover ? 'p' : DialogDescription" class="directory"><bdi>{{ directory }}</bdi></component>
          <dl><slot /></dl>
          <dl v-if="mode || $slots.info">
            <div v-if="mode" class="mode-cell">
              <button class="mode-row" @click="picking = true">
                <span>{{ t('reader.info.languageMode') }}</span>
                <span class="result">
                  <small>{{ languageSource(mode) }}</small>
                  <span>{{ languageName(mode.language) }}</span>
                </span>
                <ChevronRight v-if="!popover" :size="16" />
              </button>
            </div>
            <slot name="info" />
          </dl>
        </template>
      </section>
    </template>
  </ReaderTool>
</template>

<style scoped>
.info-picker { padding: 0; width: fit-content; height: fit-content; overflow: hidden; }
.info-picker :deep(.mode-panel) { max-width: 100%; }
.file-info {
  overflow-wrap: anywhere;
}

.dialog.file-info {
  width: min(420px, 100vw - 28px);
  max-height: calc(100dvh - 28px);
  padding: 8px 20px 18px;
}

.workspace-popover.file-info {
  width: min(352px, 100vw - 16px);
  padding: 14px 16px;
}

.file-info header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-weight: 650;
}

.dialog.file-info header { margin-right: -12px; }
.workspace-popover.file-info header { font-size: 15px; }

.file-info bdi {
  white-space: pre-wrap;
}

.directory {
  font: 13px/1.5 ui-monospace, monospace;
  color: var(--muted);
  max-height: 25dvh;
  overflow-y: auto;
}

.workspace-popover .directory {
  font-size: 12px;
  margin-top: 3px;
}

.file-info dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 12px 18px;
  padding-top: 16px;
  margin-top: 16px;
  border-top: 1px solid var(--border);
  font-size: 14px;
}

.workspace-popover.file-info dl {
  margin-top: 11px;
  padding-top: 11px;
  gap: 7px 16px;
}

.file-info :deep(dt) { color: var(--muted); }
.file-info :deep(dd) { text-align: right; }
.mode-cell { grid-column: 1 / -1; margin-block: -6px; }
.mode-row { display: flex; align-items: center; gap: 7px; width: calc(100% + 16px); margin: 0 -8px; padding: 0 8px;
  color: var(--muted); min-height: var(--control-size); border-radius: 8px; }
.mode-row > span:first-child { flex: none; }
.mode-row svg { flex: none; margin-right: -4px; }
.result { display: flex; align-items: center; flex-wrap: wrap; justify-content: end; gap: 2px 10px;
  margin-left: auto; color: var(--accent); font-weight: 550; text-align: right; }
.result small { font-size: 12px; line-height: 1.3; color: var(--muted); font-weight: 400; }
.workspace-popover .result { font-weight: 400; }
.workspace-popover .result small { font-size: 13px; }
@media (hover: hover) {
  .mode-row:hover { background: var(--soft); }
}
</style>
