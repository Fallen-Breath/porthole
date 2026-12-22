<script setup lang="ts">
import { RefreshCw } from '@lucide/vue'
import { PopoverClose, PopoverPortal } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { PopoverContent } from './overlays'
import { autoRefresh } from './preferences'

defineProps<{ label: string; busy?: boolean }>()
const emit = defineEmits<{ refresh: [] }>()
const { t } = useI18n()
</script>

<template>
  <PopoverPortal>
    <PopoverContent class="workspace-popover refresh-menu density-aware" align="end" :side-offset="5"
                    :collision-padding="8" :aria-label="t('workspace.refreshOptions')">
      <PopoverClose class="action" :disabled="busy" @click="emit('refresh')">
        <RefreshCw :size="17" />{{ label }}
      </PopoverClose>
      <hr>
      <label>
        {{ t('workspace.autoRefresh') }}
        <input v-model="autoRefresh" type="checkbox">
      </label>
    </PopoverContent>
  </PopoverPortal>
</template>

<style scoped>
:global(.refresh-menu) {
  width: min(208px, 100vw - 16px);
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
  cursor: pointer;
}

.action svg { color: var(--muted); }

hr {
  margin: 4px 9px;
  border-color: var(--border);
}

label {
  justify-content: space-between;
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
