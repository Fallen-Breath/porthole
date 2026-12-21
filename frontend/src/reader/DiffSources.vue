<script setup lang="ts">
import { FileInput, GitCommitHorizontal, Layers } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Comparison } from '../api/git'
import type { SourceChoice } from './reader'

const props = defineProps<{
  diff: Comparison
  row?: { old: number; next: number }
  side?: SourceChoice['side']
}>()
const emit = defineEmits<{ open: [choice: SourceChoice] }>()
const { t } = useI18n()

const actions = computed(() => {
  const { diff, row, side = 'new' } = props
  const result = []
  for (const key of ['old', 'new'] as const) {
    const { source, mode, id, commit } = diff[key]
    const line = key === 'old' ? row?.old : row?.next
    if (source !== 'head' && source !== 'index') continue
    if (!id || mode === '160000' || (row && !line)) continue
    result.push({
      icon: commit ? GitCommitHorizontal : Layers, label: commit ? 'head' : 'index',
      choice: { side: key, line, blob: id },
    })
  }
  // A symlink's Git content is its link text, not the target file.
  if (diff.new.mode !== '160000' && diff.new.mode !== '120000' && diff[side].mode !== '120000') {
    result.push({
      icon: FileInput, label: 'current',
      choice: { side, line: side === 'old' ? row?.old : row?.next },
    })
  }
  return result
})
</script>

<template>
  <button v-for="{ icon, label, choice } in actions" :key="label" class="action" @click="emit('open', choice)">
    <component :is="icon" :size="17" />
    {{ t('git.diff.open.' + label) }}
    <span v-if="choice.line" class="number">{{ t('git.diff.line', { line: choice.line }) }}</span>
  </button>
</template>

<style scoped>
.number {
  margin-left: auto;
  white-space: nowrap;
  color: var(--muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
</style>
