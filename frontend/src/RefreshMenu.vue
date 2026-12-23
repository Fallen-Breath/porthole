<script setup lang="ts">
import { Pause, Play, RefreshCw } from '@lucide/vue'
import { PopoverClose, PopoverPortal } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import RefreshTime from './RefreshTime.vue'
import { PopoverContent } from './overlays'
import { autoRefresh } from './preferences'

withDefaults(defineProps<{
  label: string
  busy?: boolean
  disabled?: boolean
  paused?: boolean
  updated?: number
}>(), { paused: undefined })
const emit = defineEmits<{ refresh: []; togglePause: [] }>()
const { t } = useI18n()
</script>

<template>
  <PopoverPortal>
    <PopoverContent class="workspace-popover refresh-menu density-aware" align="end" :side-offset="5"
                    :collision-padding="8" :aria-label="t('workspace.refreshOptions')">
      <PopoverClose class="action" :disabled="busy || disabled" @click="emit('refresh')">
        <RefreshCw :size="17" />{{ label }}
      </PopoverClose>
      <div v-if="updated" class="px-2.5 pb-1">
        <RefreshTime :updated="updated" />
      </div>
      <hr>
      <label>
        {{ t('workspace.autoRefresh') }}
        <input v-model="autoRefresh" type="checkbox">
      </label>
      <PopoverClose v-if="paused !== undefined" class="action" :disabled="busy || !autoRefresh" @click="emit('togglePause')">
        <component :is="paused ? Play : Pause" :size="17" />{{ t(paused ? 'reader.resume' : 'reader.pause') }}
      </PopoverClose>
    </PopoverContent>
  </PopoverPortal>
</template>

<style scoped>
:global(.refresh-menu) {
  width: max-content;
  min-width: min(208px, 100vw - 16px);
  max-width: calc(100vw - 16px);
  overflow-y: auto;
  font-size: 14px;
}

.action, label {
  display: flex;
  align-items: center;
  min-height: var(--control-size);
  gap: 10px;
  padding: 6px 10px;
  border-radius: 8px;
}

.action { text-align: left; }
.action svg { flex: none; color: var(--muted); }

hr {
  margin: 4px 9px;
  border-color: var(--border);
}

label {
  justify-content: space-between;
  cursor: pointer;
}

input {
  flex: none;
  width: 17px;
  height: 17px;
  accent-color: var(--accent);
}

@media (hover: hover) {
  .action:enabled:hover, label:hover { background: var(--soft); }
}
</style>
