<script setup lang="ts">
import { GalleryVertical } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import type SegmentView from './SegmentView.vue'

defineProps<{ reader: InstanceType<typeof SegmentView> }>()
const emit = defineEmits<{ close: [] }>()
const { t, n } = useI18n()
</script>

<template>
  <template v-if="reader.segment">
    <template v-if="reader.segment.partial">
      <dt>{{ t('reader.segment.mode') }}</dt>
      <dd class="mode"><GalleryVertical :size="15" aria-hidden="true" />{{ t('reader.segment.partial') }}</dd>
    </template>
    <dt>{{ t('reader.info.lineCount') }}</dt>
    <dd v-if="reader.lineCount">{{ n(reader.lineCount) }}</dd>
    <dd v-else>
      <button class="count" @click="reader.segment.resolve(true); emit('close')">{{ t('reader.segment.countLines') }}</button>
    </dd>
    <template v-if="reader.segment.size">
      <dt>{{ t('reader.segment.range') }}</dt>
      <dd>{{ n(reader.segment.first) }}–{{ n(reader.segment.end - 1) }}</dd>
    </template>
    <template v-if="reader.lineEnding">
      <dt>{{ t('reader.segment.endings') }}</dt><dd>{{ reader.lineEnding }}</dd>
    </template>
    <dd v-if="reader.mode.syntax" class="scope">{{ t('reader.segment.localSyntax') }}</dd>
  </template>
</template>

<style scoped>
.mode { display: flex; justify-content: end; align-items: center; gap: 5px; }
.mode svg { flex: none; }
.count { color: var(--accent); font-weight: 550; }
.scope { grid-column: 1 / -1; text-align: start; color: var(--muted); font-size: 13px; }
</style>
