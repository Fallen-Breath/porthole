<script setup lang="ts">
import { Undo2 } from '@lucide/vue'
import { computed, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Setting } from './settings'

const props = defineProps<{ item: Setting; input?: string; label?: string; onReset?: () => void }>()
const { t } = useI18n()
const hint = computed(() => t('preferences.resetTo', { value: props.item.initial }))

function reset(event: MouseEvent) {
  if (props.onReset) return props.onReset()
  const field = (event.currentTarget as HTMLElement).closest('fieldset, .setting, [role="group"]')
  props.item.reset()
  if (event.detail === 0) nextTick(() => {
    field?.querySelector<HTMLElement>('input:checked, input[type="checkbox"], input[type="number"], button[aria-haspopup="menu"]')
      ?.focus({ preventScroll: true })
  })
}
</script>

<template>
  <span class="setting-name" :class="{ modified: item.modified }">
    <label v-if="input" :for="input">{{ label ?? item.title }}</label>
    <span v-else>{{ item.title }}</span>
    <button v-if="item.modified" type="button" :title="hint" :aria-label="item.title + ' ' + hint" @click="reset">
      <Undo2 :size="17" />
    </button>
  </span>
</template>

<style scoped>
.setting-name { display: flex; align-items: center; gap: 6px; min-width: 0; position: relative; }
.modified::before {
  content: '';
  position: absolute;
  width: 3px;
  height: 23px;
  left: max(-14px, 6px - var(--pad));
  background: var(--accent);
  border-radius: 3px;
}

button {
  flex: none;
  display: inline-grid;
  place-items: center;
  color: var(--accent);
  margin-block: -9px;
  border-radius: 9px;
  width: 40px;
  height: 40px;
  position: relative;
}

@media (hover: hover) {
  button:hover { background: var(--soft); color: var(--hover); }
}

button:active { background: var(--selected); }
</style>
