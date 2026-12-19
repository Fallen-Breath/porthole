<script setup lang="ts">
import { ArrowLeft, Infinity as InfinityIcon } from '@lucide/vue'
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { tabLimit } from './panes'

const emit = defineEmits<{ back: []; limit: [limit: number] }>()
const { t } = useI18n()
const back = useTemplateRef('back')
const presets = [5, 10, 20, 0]
const initialLimit = tabLimit.value
// Keep typed digits as text so entering 50 doesn't select the 5 preset mid-edit.
const limit = ref(presets.includes(initialLimit) ? initialLimit : String(initialLimit))
const custom = computed({
  get: () => typeof limit.value === 'string' ? limit.value : '',
  set: (value: string) => { limit.value = value || 0 },
})
const valid = computed(() =>
  !custom.value || /^[1-9][0-9]*$/.test(custom.value) && Number.isSafeInteger(Number(custom.value)))
const limitChanged = computed(() => Number(limit.value) !== initialLimit)

onMounted(() => back.value?.focus())

function apply() {
  emit('limit', Number(limit.value))
  emit('back')
}
</script>

<template>
  <form @submit.prevent="apply">
    <header>
      <button ref="back" type="button" class="toolbar-button" :aria-label="t('common.back')" @click="emit('back')">
        <ArrowLeft :size="18" />
      </button>
      <h2>{{ t('tabs.settings.title') }}</h2>
      <button class="toolbar-button apply" :disabled="!valid || !limitChanged">{{ t('common.apply') }}</button>
    </header>
    <fieldset>
      <legend>{{ t('tabs.settings.limit') }}</legend>
      <div class="limits">
        <div class="segmented-control" @keydown.enter.prevent>
          <label v-for="value in presets" :key="value" :title="value ? undefined : t('tabs.settings.unlimited')">
            <input type="radio" name="tabLimit" :checked="limit === value"
                   :aria-label="value ? undefined : t('tabs.settings.unlimited')" @change="limit = value">
            <template v-if="value">{{ value }}</template>
            <InfinityIcon v-else :size="18" />
          </label>
        </div>
        <input v-model="custom" class="custom" :class="{ selected: custom }" inputmode="numeric" autocomplete="off"
               :aria-label="t('tabs.settings.customLimit')" :aria-invalid="!valid">
      </div>
    </fieldset>
  </form>
</template>

<style scoped>
header {
  display: flex;
  align-items: center;
  min-height: var(--control-size);
  gap: 4px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border);
}

h2 { flex: 1; font-weight: 650; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.apply { color: var(--accent); font-weight: 600; }
.apply:disabled { background: none; color: var(--muted); cursor: default; }

fieldset { min-width: 0; margin: 0 8px 10px; }
legend { line-height: var(--control-size); color: var(--muted); }

.limits {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.segmented-control { flex: 1; }
.segmented-control label { min-width: var(--control-size); }

.custom {
  width: min(25%, 88px);
  min-width: var(--control-size);
  min-height: var(--control-size);
  padding-inline: 4px;
  text-align: center;
  border: 1px solid var(--input-border);
  border-radius: 8px;
  outline-color: var(--accent);
}

.open-files:not(.wide) .custom { font-size: 16px; }
.custom.selected { color: var(--accent); border-color: currentColor; }
.custom[aria-invalid="true"] { color: var(--error); }
</style>
