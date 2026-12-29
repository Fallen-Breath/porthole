<script setup lang="ts">
import { ArrowDown, ArrowLeft, ArrowLeftToLine } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { showLineNumbers } from '../reader'

const { side, atLeft, lastLine, line } = defineProps<{
  side: 'above' | 'below' | 'both'
  atLeft: boolean
  lastLine: boolean
  line?: number
}>()
const emit = defineEmits<{
  jump: [mode: 'lineStart' | 'nextLine']
  readLeft: []
}>()
const { t } = useI18n()
const hint = computed(() => {
  if (side === 'below') return t(lastLine ? 'reader.segment.lastHint' : 'reader.segment.scrollHint')
  if (side === 'both') return atLeft || lastLine ? '' : t('reader.segment.longLine')
  return line && showLineNumbers.value ? t('reader.segment.longLineNumber', { line }) : t('reader.segment.lineTail')
})
</script>

<template>
  <div class="line-actions density-aware" role="group" :aria-label="t('reader.segment.navigation')">
    <div class="items">
      <span v-if="hint" class="hint" :role="lastLine ? 'status' : undefined">{{ hint }}</span>
      <template v-if="side !== 'below'">
        <button @click="emit('jump', 'lineStart')">
          <ArrowLeftToLine :size="15" />{{ t('reader.segment.goLineStart') }}
        </button>
        <button v-if="atLeft" @click="emit('readLeft')">
          <ArrowLeft :size="15" />{{ t('reader.segment.readLeft') }}
        </button>
      </template>
      <button v-if="side !== 'above' && !lastLine" @click="emit('jump', 'nextLine')">
        <ArrowDown :size="15" />{{ t('reader.segment.goNextLine') }}
      </button>
      <span v-if="side === 'both' && lastLine" role="status">{{ t('reader.segment.lastLine') }}</span>
    </div>
  </div>
</template>

<style scoped>
.line-actions {
  position: sticky;
  left: 0;
  width: var(--edge-width, 100%);
  padding-inline: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: var(--muted);
  white-space: normal;
  cursor: default;
}
.line-actions::before, .line-actions::after {
  content: "";
  flex: 1;
  height: 1px;
  background: var(--border);
}
.items {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  min-width: 0;
  gap: 0 4px;
}
button, span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: var(--control-size);
  padding-inline: 10px;
}
button { font-weight: 500; color: var(--accent); border-radius: 6px; flex: none; }
button:focus-visible { outline-offset: -2px; }
.hint { font-size: 12px; padding-inline: 6px; }
svg { flex-shrink: 0; }
@media (hover: hover) {
  button:hover { background: var(--selected); color: var(--hover); }
}
</style>
