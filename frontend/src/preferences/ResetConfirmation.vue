<script setup lang="ts">
import { DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { DialogContent } from '../overlays'
import ChangeSummary from './ChangeSummary.vue'
import type { ChangeSection, Group } from './settings'

defineProps<{ scope: Group | 'all'; sections: ChangeSection[] }>()
const emit = defineEmits<{ close: []; apply: [] }>()
const { t } = useI18n()
</script>

<template>
  <DialogRoot open @update:open="emit('close')">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog confirm-reset" :aria-describedby="undefined">
        <DialogTitle>
          {{ scope === 'all' ? t('preferences.confirmAll') : t('preferences.confirmGroup', { group: t('preferences.' + scope) }) }}
        </DialogTitle>
        <ChangeSummary :sections :grouped="scope === 'all'" />
        <footer>
          <DialogClose class="toolbar-button">{{ t('common.cancel') }}</DialogClose>
          <button class="primary-button" @click="emit('apply')">{{ t('preferences.reset') }}</button>
        </footer>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.dialog-overlay { backdrop-filter: blur(1px); }
.confirm-reset {
  display: flex;
  flex-direction: column;
  width: min(480px, 100vw - 32px);
  height: max-content;
  max-height: min(90dvh, 700px);
  --inset: clamp(18px, 5vw, 26px);
}

h2 { font-size: 18px; font-weight: 650; padding: 21px var(--inset) 14px; line-height: 1.4; }

footer {
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  align-items: center;
  padding: 12px var(--inset) 16px;
  border-top: 1px solid var(--border);
}
footer button { margin: 0; font-size: 15px; min-width: 80px; width: auto; height: 42px; }
</style>
