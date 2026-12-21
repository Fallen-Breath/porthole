<script setup lang="ts">
import { ChevronLeft, ChevronRight, FolderGit2, FoldVertical, UnfoldVertical, WrapText } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Repository } from '../api/git'
import { displayPath } from '../files/directory'
import type { DiffEntry } from '../git/changeRows'
import { scrollHorizontally } from '../scroll'
import type DiffView from './DiffView.vue'
import { expanded } from './context'
import { diffPath } from './diff'
import { diffWrap, type DiffPage } from './reader'

const props = defineProps<{
  page: DiffPage
  reader: InstanceType<typeof DiffView> | null
  access?: Repository['access']
}>()
const emit = defineEmits<{ review: [entry: DiffEntry] }>()
const { t } = useI18n()
const diff = computed(() => props.page.content)
const hasExpanded = computed(() => expanded(props.page.context))
const entries = computed(() => props.page.order?.entries ?? [])
const index = computed(() => entries.value.findIndex(entry =>
  entry.scope === props.page.scope && entry.path === props.page.path))
const previous = computed(() => adjacent(-1))
const next = computed(() => adjacent(1))
const folder = computed(() => displayPath(props.page.repositoryPath.split('/').pop() || '/'))

function adjacent(step: number) {
  if (index.value < 0) return
  let i = index.value + step
  while (entries.value[i] && props.page.order!.gone.has(entries.value[i]!)) i += step
  return entries.value[i]
}
</script>

<template>
  <div class="location" @wheel="scrollHorizontally">
    <FolderGit2 :size="16" /><bdi>{{ folder }}</bdi>
    <bdi class="path">{{ diffPath(diff) }}</bdi>
  </div>
  <div v-if="page.order && index >= 0" class="sequence">
    <button class="toolbar-button" :disabled="!previous || access !== 'trusted'" :aria-label="t('git.diff.previous')"
            :title="t('git.diff.previous')" @click="emit('review', previous!)"><ChevronLeft :size="19" /></button>
    <span>{{ index + 1 }}/<wbr>{{ entries.length }}{{ page.order.incomplete ? '+' : '' }}</span>
    <button class="toolbar-button" :disabled="!next || access !== 'trusted'" :aria-label="t('git.diff.next')"
            :title="t('git.diff.next')" @click="emit('review', next!)"><ChevronRight :size="19" /></button>
  </div>
  <button class="toolbar-button" :disabled="!reader?.expandable || reader.full || access !== 'trusted'"
          :title="t('git.diff.full')" :aria-label="t('git.diff.full')" @click="reader?.show('all')">
    <UnfoldVertical :size="18" />
  </button>
  <button class="toolbar-button" :disabled="!reader || !hasExpanded"
          :title="t('git.diff.collapse')" :aria-label="t('git.diff.collapse')" @click="reader?.collapse()">
    <FoldVertical :size="18" />
  </button>
  <button class="toolbar-button" :disabled="!diff.hunks.length" :aria-pressed="diffWrap" :title="t('reader.wrap')"
          :aria-label="t('reader.wrap')" @click="diffWrap = !diffWrap">
    <WrapText :size="18" />
  </button>
</template>

<style scoped>
.location {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
  overflow: auto;
  scrollbar-width: none;
  white-space: pre;
  padding-inline: 10px;
}
.location svg { flex: none; }
.sequence { display: contents; }
.sequence span {
  flex: none;
  min-width: 5ch;
  margin-inline: 6px;
  text-align: center;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.sequence button:last-child { margin-right: 8px; }
@container (width < 610px) {
  .location { display: none; }
  .sequence button:last-child { margin-right: auto; }
}
@container (width < 480px) {
  .sequence span { font-size: 12px; margin-inline: 4px; max-width: 8ch; }
}
.path { padding-left: 10px; border-left: 1px solid var(--border); color: var(--ink); }
.toolbar-button[aria-pressed="true"] { color: var(--accent); }
</style>
