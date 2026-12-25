<script setup lang="ts">
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Columns2, CopyMinus, ListX, Pause, Pin, PinOff, Play, RefreshCw, X,
} from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { autoRefreshEnabled } from '../preferences'
import { canPause, canRefresh, refreshKind, refreshLabel } from '../reader/reader'
import type { CloseTabs, ReadingTab } from './tabs'

const props = defineProps<{ tabs: ReadingTab[]; tab: ReadingTab; vertical?: boolean; trusted?: boolean }>()
const emit = defineEmits<{
  dismiss: []
  split: [tab: ReadingTab]
  refresh: [tab: ReadingTab]
  pin: [tab: ReadingTab]
  move: [tab: ReadingTab, index: number]
  close: [tab: ReadingTab, mode: CloseTabs]
}>()
const { t } = useI18n()
const index = computed(() => props.tabs.indexOf(props.tab))
const file = computed(() => {
  const { source } = props.tab
  if (canRefresh(source)) return source
})
</script>

<template>
  <div class="tab-actions" @click="emit('dismiss')">
    <button @click="emit('split', tab)"><Columns2 :size="17" />{{ t('workspace.openInOtherPane') }}</button>
    <template v-if="file">
      <hr>
      <button :disabled="tab.refreshing || (!!(file.scope || file.version) && !trusted)" @click="emit('refresh', tab)">
        <RefreshCw :size="17" />{{ t(refreshLabel(file)) }}
      </button>
      <button v-if="canPause(file) && autoRefreshEnabled(refreshKind(file))"
              :disabled="tab.refreshing" @click="file.paused = !file.paused">
        <component :is="file.paused ? Play : Pause" :size="17" />{{ t(file.paused ? 'tabs.resume' : 'tabs.pause') }}
      </button>
      <hr>
    </template>
    <button @click="emit('pin', tab)">
      <component :is="tab.pinned ? PinOff : Pin" :size="17" />{{ t(tab.pinned ? 'tabs.unpin' : 'tabs.pin') }}
    </button>
    <button :disabled="index === 0" @click="emit('move', tab, index - 1)">
      <component :is="vertical ? ArrowUp : ArrowLeft" :size="17" />{{ t(vertical ? 'tabs.moveUp' : 'tabs.moveLeft') }}
    </button>
    <button :disabled="index === tabs.length - 1" @click="emit('move', tab, index + 1)">
      <component :is="vertical ? ArrowDown : ArrowRight" :size="17" />{{ t(vertical ? 'tabs.moveDown' : 'tabs.moveRight') }}
    </button>
    <hr>
    <button @click="emit('close', tab, 'one')"><X :size="17" />{{ t('tabs.close') }}</button>
    <button :disabled="!tabs.some(other => other !== tab && !other.pinned)" @click="emit('close', tab, 'others')">
      <CopyMinus :size="17" />{{ t('tabs.closeOthers') }}
    </button>
    <button :disabled="!tabs.some(other => !other.pinned)" @click="emit('close', tab, 'all')">
      <ListX :size="17" />{{ t('tabs.closeAll') }}
    </button>
  </div>
</template>

<style scoped>
.tab-actions {
  overflow-y: auto;
  overscroll-behavior: contain;
}

button {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: var(--control-size);
  gap: 13px;
  padding-inline: 12px;
  border-radius: 9px;
  font-size: 15px;
}

button svg { color: var(--muted); }
hr { margin: 5px 10px; border-color: var(--border); }

@media (hover: hover) {
  .open-files button:enabled:hover { color: var(--accent); background: var(--soft); }
}
</style>
