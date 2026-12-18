<script setup lang="ts">
import { TriangleAlert } from '@lucide/vue'
import { PopoverClose, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { PopoverContent } from '../overlays'
import type { DirectoryFailure } from './directory'

defineProps<{ error: DirectoryFailure['error']; root?: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
</script>

<template>
  <PopoverRoot>
    <PopoverTrigger as-child>
      <button class="refresh-error" :aria-label="t(root ? 'rootRefreshFailed' : 'refreshFailed')"
              :title="t('folderError.' + error)" @click.stop>
        <TriangleAlert :size="16" />
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent as-child :side-offset="4" :collision-padding="8">
        <div class="workspace-popover refresh-retry density-aware" :aria-label="t(root ? 'rootRefreshFailed' : 'refreshFailed')">
          {{ t('folderError.' + error) }}
          <PopoverClose class="toolbar-button" @click="emit('retry')">{{ t('retry') }}</PopoverClose>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style scoped>
.refresh-error {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: var(--control-size);
  color: var(--warning);
}

.refresh-retry {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  width: fit-content;
  padding: 3px 4px 3px 12px;
  font-size: 14px;
}

.refresh-retry button {
  color: var(--accent);
}
</style>
