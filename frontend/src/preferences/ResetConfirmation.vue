<script setup lang="ts">
import { ArrowRight } from '@lucide/vue'
import { DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { DialogContent } from '../overlays'
import type { Group, Setting } from './settings'

defineProps<{ scope: Group | 'all'; sections: { group: Group; items: Setting[] }[] }>()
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
        <div class="summary">
          <section v-for="{ group, items } in sections" :key="group">
            <h4 v-if="scope === 'all'">{{ t('preferences.' + group) }}</h4>
            <div v-for="item in items" :key="item.title" class="entry">
              <span>{{ item.title }}</span>
              <span class="targets">
                <span>{{ item.current }}</span>
                <ArrowRight :size="14" />
                <strong>{{ item.initial }}</strong>
              </span>
            </div>
          </section>
        </div>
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
.summary {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding: 0 var(--inset) 12px;
}

section + section { border-top: 1px solid var(--border); margin-top: 10px; padding-top: 12px; }
h4 { color: var(--muted); font-size: 13px; font-weight: 550; margin-bottom: 4px; }
.entry { display: flex; flex-wrap: wrap; gap: 3px 12px; align-items: center; padding: 5px 0; font-size: 14px; }
.targets { display: flex; gap: 7px; align-items: center; color: var(--muted); margin-left: auto; min-width: 0; }
.targets svg { flex: none; color: var(--subtle); }
strong { color: var(--accent); font-weight: 600; }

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
