<script setup lang="ts">
import { ArrowLeft, Check, FileText, TriangleAlert, X } from '@lucide/vue'
import { DialogTitle } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { textEncodings, type TextEncoding } from '../api/file'
import { displayPath } from '../files/directory'
import { encodingLabel, type EncodingControl } from './reader'

const props = defineProps<{ control: EncodingControl; popover: boolean; fromInfo?: boolean }>()
const emit = defineEmits<{ close: []; back: [] }>()
const { t } = useI18n()

function select(encoding?: TextEncoding) {
  props.control.select(encoding)
  emit('close')
}
</script>

<template>
  <section class="encoding-panel" :class="{ popover }">
    <header>
      <button v-if="fromInfo" class="toolbar-button back" :aria-label="t('common.back')" @click="emit('back')">
        <ArrowLeft :size="19" />
      </button>
      <component :is="popover ? 'h2' : DialogTitle">{{ t('reader.encoding.reopen') }}</component>
      <button class="toolbar-button" :aria-label="t('common.close')" @click="emit('close')"><X :size="19" /></button>
    </header>
    <p class="filename"><FileText :size="15" /><bdi>{{ displayPath(control.name) }}</bdi></p>
    <p v-if="control.warning" class="warning">
      <TriangleAlert :size="15" aria-hidden="true" />{{ control.warning }}
    </p>
    <p v-if="control.paused" class="warning">{{ t('reader.encoding.paused') }}</p>
    <div class="choices">
      <button class="choice" :aria-pressed="!control.file?.manual" :disabled="control.busy" @click="select()">
        {{ t('modes.automatic') }}
        <small v-if="control.file && !control.file.manual">{{ encodingLabel(control.file) }}</small>
        <Check v-if="!control.file?.manual" :size="17" />
      </button>
      <button v-for="item in textEncodings" :key="item" class="choice" :disabled="control.busy"
              :aria-pressed="!!control.file?.manual && control.file.encoding === item" @click="select(item)">
        {{ item.toUpperCase() }}
        <Check v-if="control.file?.manual && control.file.encoding === item" :size="17" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.encoding-panel {
  --inset: 20px;
  width: min(370px, 100vw - 28px);
  max-height: calc(100dvh - 28px);
  color: var(--ink);
  padding: 0;
  overflow-y: auto;
  font-size: 15px;
}
.encoding-panel.popover {
  --inset: 16px;
  width: min(324px, 100vw - 24px);
  max-height: var(--reka-popover-content-available-height);
  font-size: 14px;
}
header, .filename, .choice {
  display: flex;
  align-items: center;
  gap: 8px;
}
header { padding: 6px calc(var(--inset) - 10px) 2px var(--inset); }
h2 { font-size: 17px; font-weight: 650; margin-inline-end: auto; line-height: 1.25; }
.popover h2 { font-size: 16px; }
.back { margin-inline-start: -10px; }
.filename, .warning { padding: 2px var(--inset) 10px; font-size: 14px; color: var(--muted); }
.filename svg, .warning svg { flex: none; }
.filename bdi { white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.warning { display: flex; align-items: center; gap: 7px; color: var(--warning); font-size: 13px; }
.choices { padding: 6px 8px 8px; border-top: 1px solid var(--border); }
.choice {
  width: 100%; padding: 0 calc(var(--inset) - 8px); border-radius: 8px;
  min-height: 44px;
}
.popover .choice { min-height: max(36px, var(--control-size)); }
.choice[aria-pressed="true"] { color: var(--accent); font-weight: 550; }
.choice svg { margin-inline-start: auto; flex: none; }
.choice small { color: var(--muted); font-size: 13px; font-weight: 400; }
@media (hover: hover) {
  .choice:hover { background: var(--soft); }
}
</style>
