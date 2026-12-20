<script setup lang="ts">
import { Info, X } from '@lucide/vue'
import { DialogClose, DialogDescription, DialogTitle } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import ReaderTool from './ReaderTool.vue'

defineProps<{ name: string; directory: string; wide: boolean; disabled?: boolean }>()
const { t } = useI18n()
</script>

<template>
  <ReaderTool :wide="wide" align="end">
    <template #trigger>
      <button class="toolbar-button" :disabled="disabled" :title="t('reader.info.title')" :aria-label="t('reader.info.title')">
        <Info :size="18" />
      </button>
    </template>
    <template #default="{ popover }">
      <section class="file-info">
        <header>
          <component :is="popover ? 'h2' : DialogTitle"><bdi>{{ name }}</bdi></component>
          <DialogClose v-if="!popover" class="toolbar-button" :aria-label="t('common.close')"><X :size="19" /></DialogClose>
        </header>
        <component :is="popover ? 'p' : DialogDescription" class="directory"><bdi>{{ directory }}</bdi></component>
        <dl><slot /></dl>
        <dl v-if="$slots.info"><slot name="info" /></dl>
      </section>
    </template>
  </ReaderTool>
</template>

<style scoped>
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
</style>
