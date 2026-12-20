<script setup lang="ts">
import { Check, Ellipsis, LocateFixed, RefreshCw, TriangleAlert } from '@lucide/vue'
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FileActions from '../files/FileActions.vue'
import { absolutePath, displayPath } from '../files/directory'
import { actionAnchor, formatSize, modifiedDate } from '../files/display'
import ReaderInfo from './ReaderInfo.vue'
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
const location = { root: props.source.root ?? props.root, path: props.source.path }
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
    <ReaderInfo :wide="wide" :name="name" :directory="directory" :disabled="!file">
      <template v-if="file">
        <dt>{{ t('files.fields.size') }}</dt><dd>{{ formatSize(file.size) }}</dd>
        <dt>{{ t('files.fields.modified') }}</dt><dd>{{ modifiedDate.format(file.modified) }}</dd>
      </template>
      <template v-if="$slots.info" #info><slot name="info" /></template>
    </ReaderInfo>
    <button v-if="!source.root" class="toolbar-button" :title="t('files.locate')" :aria-label="t('files.locate')" @click="emit('locate')">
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
</style>
