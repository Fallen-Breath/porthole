<script setup lang="ts">
import { ChevronRight, CircleStop, FileText, Pause, Play, RefreshCw, Settings } from '@lucide/vue'
import { PopoverClose, PopoverPortal, injectPopoverRootContext } from 'reka-ui'
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'

import RefreshTime from './RefreshTime.vue'
import { fullReadLimit } from './api/file'
import { formatSize } from './files/display'
import { PopoverContent } from './overlays'
import { autoRefreshEnabled, type RefreshKind } from './preferences'
import { openSettingsKey } from './preferences/settings'

const props = withDefaults(defineProps<{
  kind: RefreshKind
  label: string
  busy?: boolean
  disabled?: boolean
  paused?: boolean
  changeLabel?: string
  changed?: boolean
  watching?: boolean
  updated?: number
  segmentedFileSize?: number
  fullProgress?: number | null
}>(), { paused: undefined, watching: undefined })
const emit = defineEmits<{ refresh: []; togglePause: []; readFull: []; cancelFull: [] }>()
const { t } = useI18n()
const enabled = computed(() => autoRefreshEnabled(props.kind))
const tooLarge = computed(() => props.segmentedFileSize !== undefined && props.segmentedFileSize > fullReadLimit)
const fullLabel = computed(() => {
  if (tooLarge.value) return t('reader.full.read')
  return t(enabled.value && !props.paused ? 'reader.full.pause' : 'reader.full.latest')
})
const { triggerElement } = injectPopoverRootContext()
const openRefreshSettings = inject(openSettingsKey)!

function openSettings(event: MouseEvent) {
  // The menu item disappears on selection. Return to the refresh button when settings close.
  triggerElement.value?.focus({ preventScroll: true })
  openRefreshSettings({ kind: props.kind, focusControl: event.detail === 0 })
}
</script>

<template>
  <PopoverPortal>
    <PopoverContent class="workspace-popover refresh-menu density-aware" align="end" :side-offset="5"
                    :collision-padding="8" :aria-label="t('workspace.refreshOptions')">
      <PopoverClose class="action" :disabled="busy || disabled" @click="emit('refresh')">
        <RefreshCw :size="17" />{{ label }}
        <span v-if="watching !== undefined" class="status" :class="{ invisible: !watching }">
          {{ t('workspace.watching') }}
        </span>
        <RefreshTime v-if="updated" :updated="updated" in-menu />
      </PopoverClose>
      <PopoverClose v-if="fullProgress !== undefined" class="action" @click="emit('cancelFull')">
        <CircleStop :size="17" />{{ t('reader.full.cancel') }}
        <span v-if="fullProgress !== null" class="status">{{ fullProgress }}%</span>
      </PopoverClose>
      <PopoverClose v-else-if="segmentedFileSize !== undefined" class="action" :disabled="busy || tooLarge" @click="emit('readFull')">
        <FileText :size="17" />{{ fullLabel }}
        <span v-if="tooLarge" class="status">{{ t('reader.full.limit', { size: formatSize(fullReadLimit) }) }}</span>
      </PopoverClose>
      <div v-if="paused !== undefined" class="refresh-row">
        <PopoverClose class="action" :disabled="busy || !enabled" @click="emit('togglePause')">
          <component :is="paused ? Play : Pause" :size="17" />{{ t(paused ? 'reader.resume' : 'reader.pause') }}
        </PopoverClose>
        <span v-if="changeLabel" class="change" :class="{ invisible: !changed }">{{ changeLabel }}</span>
      </div>
      <hr>
      <PopoverClose class="action" aria-haspopup="dialog" @click="openSettings">
        <Settings :size="17" />{{ t(kind === 'files' ? 'workspace.fileAutoRefresh' : 'workspace.gitAutoRefresh') }}
        <span class="status">{{ t(enabled ? 'preferences.on' : 'preferences.off') }}<ChevronRight :size="15" /></span>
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

.refresh-row { display: flex; }
.refresh-row .action { flex: auto; }

.status {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  font-size: 13px;
  color: var(--muted);
}

.change {
  display: flex;
  align-items: center;
  gap: 5px;
  padding-inline: 3px 10px;
  font-size: 13px;
  color: var(--warning);
}

.change::before {
  content: '';
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.action {
  display: flex;
  align-items: center;
  min-height: var(--control-size);
  gap: 10px;
  padding: 6px 10px;
  border-radius: 8px;
  text-align: left;
}
.action svg { flex: none; color: var(--muted); }

hr {
  margin: 4px 9px;
  border-color: var(--border);
}

@media (hover: hover) {
  .action:enabled:hover { background: var(--soft); }
}
</style>
