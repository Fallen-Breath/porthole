<script setup lang="ts">
import { Minus, Plus } from '@lucide/vue'
import { useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingName from './SettingName.vue'
import type { NumberSetting } from './settings'

const props = defineProps<{ item: NumberSetting; unit?: string }>()
const { t } = useI18n()
const id = useId()
const field = useTemplateRef('field')
const { source } = props.item
const { min, max, step } = source

function apply() {
  const input = field.value!
  if (input.validity.valid) source.value = input.valueAsNumber
}

function adjust(direction: number) {
  field.value!.stepUp(direction)
  apply()
}

function finish() {
  field.value!.value = String(source.value)
}
</script>

<template>
  <div class="number-setting" role="group">
    <SettingName :item :input="id" />
    <div class="controls">
      <button type="button" :aria-label="t('preferences.decrease', { item: item.title })"
              :disabled="source <= min" @click="adjust(-1)">
        <Minus :size="17" />
      </button>
      <div class="field">
        <input :id ref="field" type="number" required :inputmode="step < 1 ? 'decimal' : 'numeric'"
               :min :max :step :value="source"
               @input="apply" @blur="finish" @keydown.enter.prevent="field?.blur()">
        <span v-if="unit">{{ unit }}</span>
      </div>
      <button type="button" :aria-label="t('preferences.increase', { item: item.title })"
              :disabled="source >= max" @click="adjust(1)">
        <Plus :size="17" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.number-setting, .controls, .field {
  display: flex;
  align-items: center;
}
.number-setting { justify-content: space-between; gap: 8px; margin-bottom: 12px; line-height: 1.4; }
.controls { gap: 6px; }
button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 9px;
  color: var(--accent);
  background: var(--soft);
}
button:active { background: var(--selected); }
.field {
  position: relative;
  width: 76px;
  height: 44px;
  border: 1px solid var(--input-border);
  border-radius: 9px;
}
.field:focus-within { border-color: var(--accent); }
input {
  width: 100%;
  height: 100%;
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  appearance: textfield;
  outline: none;
}
input::-webkit-inner-spin-button, input::-webkit-outer-spin-button { appearance: none; }
input:has(+ span) { padding-right: 18px; }
.field span { position: absolute; right: 10px; color: var(--muted); font-size: 14px; pointer-events: none; }
</style>
