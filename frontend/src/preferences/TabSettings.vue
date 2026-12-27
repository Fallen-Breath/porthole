<script setup lang="ts">
import { Infinity as InfinityIcon } from '@lucide/vue'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { tabLimit } from '../tabs/panes'
import SettingName from './SettingName.vue'
import { settings } from './settings'

const emit = defineEmits<{ limit: [limit: number] }>()
const { t } = useI18n()
const applyButton = useTemplateRef('applyButton')
const presets = [5, 10, 20, 0]
const limit = settings.reading.tabLimit
// Keep typed digits as text so entering 50 doesn't select the 5 preset mid-edit.
const draft = ref<number | string>()
const selected = computed(() => draft.value ?? (presets.includes(tabLimit.value) ? tabLimit.value : String(tabLimit.value)))
const custom = computed({
  get: () => typeof selected.value === 'string' ? selected.value : '',
  set: (value: string) => { draft.value = value },
})
const valid = computed(() => typeof selected.value === 'number' ||
  /^[1-9][0-9]*$/.test(custom.value) && Number.isSafeInteger(Number(custom.value)))
const canApply = computed(() => valid.value && Number(selected.value) !== tabLimit.value)

function chooseDefault() {
  draft.value = tabLimit.defaultValue
  nextTick(() => applyButton.value?.focus())
}

function cancel() {
  draft.value = undefined
}

function apply() {
  if (!canApply.value) return
  emit('limit', Number(selected.value))
  cancel()
}

defineExpose({ cancel })
</script>

<template>
  <form @submit.prevent="apply">
    <header>
      <h4><SettingName :item="limit" :on-reset="chooseDefault" /></h4>
      <button ref="applyButton" class="toolbar-button" :disabled="!canApply">{{ t('common.apply') }}</button>
    </header>
    <div class="limits">
      <div class="segmented-control" role="radiogroup" :aria-label="limit.title" @keydown.enter.prevent>
        <label v-for="value in presets" :key="value" :title="value ? undefined : t('tabs.settings.unlimited')">
          <input type="radio" name="tabLimit" :checked="selected === value"
                 :aria-label="value ? undefined : t('tabs.settings.unlimited')" @change="draft = value">
          <template v-if="value">{{ value }}</template>
          <InfinityIcon v-else :size="18" />
        </label>
      </div>
      <input v-model="custom" class="custom" :class="{ selected: custom }" inputmode="numeric" autocomplete="off"
             :placeholder="t('tabs.settings.custom')" :aria-label="t('tabs.settings.customLimit')" :aria-invalid="!valid">
    </div>
  </form>
</template>

<style scoped>
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

header button { font-size: 15px; color: var(--accent); }

.limits {
  display: flex;
  gap: 12px;
  margin-top: 8px;
}

.segmented-control { flex: 1; }
.custom {
  width: 92px;
  min-height: var(--control-size);
  padding-inline: 4px;
  text-align: center;
  border: 1px solid var(--input-border);
  border-radius: 8px;
  font-size: 16px;
}

.custom.selected { color: var(--accent); }
.custom[aria-invalid="true"] { color: var(--error); border-color: currentColor; }
.custom:focus { outline: none; border-color: var(--accent); }
</style>
