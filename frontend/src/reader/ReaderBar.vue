<script setup lang="ts">
import { Check, Ellipsis, Info, LocateFixed, RefreshCw, TriangleAlert, X } from '@lucide/vue'
import { DialogClose, DialogDescription, DialogTitle } from 'reka-ui'
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FileActions from '../files/FileActions.vue'
import { absolutePath, displayPath } from '../files/directory'
import { actionAnchor, formatSize, modifiedDate } from '../files/display'
import ReaderTool from './ReaderTool.vue'
import { fileError, type Source } from './reader'

const props = defineProps<{
  root: string
  wide: boolean
  source: Source
  position?: { line: number; column: number }
  refreshing: boolean
  refreshed: boolean
}>()
const emit = defineEmits<{
  locate: []
  split: []
  refresh: []
}>()
const { t } = useI18n()
const actions = shallowRef<{ anchor?: DOMRect }>()
const location = { root: props.root, path: props.source.path }
const path = absolutePath(location)
const separator = path.lastIndexOf('/')
const name = displayPath(path.slice(separator + 1))
const directory = displayPath(path.slice(0, separator) || '/')
const file = computed(() => props.source.content)
const staleMessage = computed(() => file.value && props.source.refreshError
  ? t('reader.stale', { reason: t(fileError(props.source.refreshError)) }) : undefined)
</script>

<template>
  <footer class="tools density-aware">
    <slot :filename="name" />
    <span v-if="$slots.default" class="separator" aria-hidden="true" />
    <button class="toolbar-button refresh" :title="staleMessage ?? t('reader.refresh')" :aria-label="t('reader.refresh')"
            :aria-description="staleMessage" :aria-busy="refreshing" :disabled="!file"
            :aria-disabled="refreshing || undefined" @click="emit('refresh')">
      <Check v-if="refreshed" class="text-(--accent)" :size="17" />
      <RefreshCw v-else :class="{ 'animate-spin': refreshing }" :size="17" />
      <TriangleAlert v-if="staleMessage" class="stale" :size="14" />
    </button>
    <ReaderTool :wide="wide" align="end">
      <template #trigger>
        <button class="toolbar-button" :disabled="!file" :title="t('reader.info.title')" :aria-label="t('reader.info.title')">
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
          <dl v-if="file">
            <dt>{{ t('files.fields.size') }}</dt><dd>{{ formatSize(file.size) }}</dd>
            <dt>{{ t('files.fields.modified') }}</dt><dd>{{ modifiedDate.format(file.modified) }}</dd>
          </dl>
          <dl v-if="$slots.info"><slot name="info" /></dl>
        </section>
      </template>
    </ReaderTool>
    <button class="toolbar-button" :title="t('files.locate')" :aria-label="t('files.locate')" @click="emit('locate')">
      <LocateFixed :size="18" />
    </button>
    <button class="toolbar-button" aria-haspopup="dialog"
            :title="t('common.moreActions')" :aria-label="t('common.moreActions')"
            @click="actions = { anchor: actionAnchor($event) }">
      <Ellipsis :size="19" />
    </button>
  </footer>

  <FileActions v-if="actions" :location="location" :item="source.item" :size="file?.size" can-split
               :position="position" :anchor="actions.anchor" @close="actions = undefined" @split="emit('split')" />
</template>

<style scoped>
.tools {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  border-top: 1px solid var(--border);
  padding-inline: 4px;
  font-size: 13px;
  color: var(--muted);
}

.tools :deep(button[data-state="open"]) {
  background: var(--soft);
  color: var(--accent);
}

.toolbar-button:disabled {
  pointer-events: none;
  opacity: .35;
}

.separator {
  height: 18px;
  border-left: 1px solid var(--border);
  margin-inline: 4px;
}

.refresh {
  position: relative;
}

.stale {
  position: absolute;
  bottom: 4px;
  right: 3px;
  background: var(--surface);
  color: var(--warning);
}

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
