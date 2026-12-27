<script setup lang="ts">
import { ChevronDown, TriangleAlert, WrapText } from '@lucide/vue'
import { DialogClose, DialogTitle } from 'reka-ui'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from '../files/directory'
import { fileIcon } from '../files/display'
import EncodingButton from './EncodingButton.vue'
import LanguageButton from './LanguageButton.vue'
import ReaderTool from './ReaderTool.vue'
import type SourceView from './SourceView.vue'
import { wrap, type EncodingControl } from './reader'

const props = defineProps<{
  wide: boolean
  reader: InstanceType<typeof SourceView>
  name: string
  encoding?: EncodingControl
}>()
const { t } = useI18n()
const lineInput = useTemplateRef('lineInput')
const positionText = computed(() => t('reader.position', props.reader.cursor))
const selectionText = computed(() => props.reader.selected ? t('reader.selectedCharacters', props.reader.selected) : '')
const targetLine = ref('')
const targetColumn = ref('')
const invalid = ref(false)
let jumped = false

function showJump(event: Event) {
  event.preventDefault()
  jumped = false
  targetLine.value = String(props.reader.cursor.line)
  targetColumn.value = ''
  invalid.value = false
  nextTick(() => lineInput.value?.select())
}

function jump(close: () => void) {
  if (!props.reader.jump(Number(targetLine.value), Number(targetColumn.value || 1))) {
    invalid.value = true
    return
  }
  jumped = true
  close()
}

function afterJump(event: Event) {
  if (!jumped) return
  event.preventDefault()
  props.reader.focus()
}
</script>

<template>
  <div class="position-space">
    <ReaderTool :wide="wide" align="start" :aria-describedby="undefined"
                @open-auto-focus="showJump" @close-auto-focus="afterJump">
      <template #trigger>
        <button class="toolbar-button position" :title="t('reader.jump.title')" :aria-label="t('reader.jump.title')"
                :aria-description="reader.selected ? positionText + ' ' + selectionText : positionText">
          <span class="coordinates">{{ positionText }}</span>
          <span class="compact-coordinates">{{ reader.cursor.line }}:{{ reader.cursor.column }}</span>
          <template v-if="reader.selected">
            <span class="selection">{{ selectionText }}</span>
            <span class="compact-selection">{{ t('reader.selectedShort', reader.selected) }}</span>
          </template>
        </button>
      </template>
      <template #default="{ popover, close }">
        <form class="jump" :class="{ 'panel panel-body': !popover }" @submit.prevent="jump(close)" @input="invalid = false">
          <DialogTitle v-if="!popover" class="font-semibold">{{ t('reader.jump.title') }}</DialogTitle>
          <div class="jump-fields">
            <label>{{ t('reader.jump.line') }}
              <input ref="lineInput" v-model="targetLine" required pattern="[0-9]+" inputmode="numeric">
            </label>
            <label>{{ t('reader.jump.column') }}
              <input v-model="targetColumn" placeholder="1" pattern="[0-9]+" inputmode="numeric">
            </label>
          </div>
          <div class="jump-summary">
            <template v-if="popover">
              <component :is="fileIcon(reader.path)" :size="16" aria-hidden="true" />
              <bdi :title="displayPath(reader.path)">{{ name }}</bdi>
            </template>
            <span aria-live="polite" :class="{ 'text-(--error)': invalid }">
              {{ invalid ? t('reader.jump.outOfRange') : t('reader.jump.lines', { count: reader.lineCount }) }}
            </span>
          </div>
          <div class="flex gap-3">
            <DialogClose v-if="!popover" class="secondary-button" type="button">{{ t('common.cancel') }}</DialogClose>
            <button :class="popover ? 'toolbar-button go' : 'primary-button'" type="submit">{{ t('common.go') }}</button>
          </div>
        </form>
      </template>
    </ReaderTool>
  </div>
  <span class="format">
    <LanguageButton :wide :mode="reader.mode" />
    <EncodingButton v-if="encoding" :control="encoding" :wide>
      <button class="toolbar-button encoding" :title="encoding.warning || t('reader.encoding.reopen')"
              :aria-label="t('reader.info.encoding') + ' ' + reader.encoding" :aria-description="encoding.warning"
              :disabled="encoding.busy">
        <TriangleAlert v-if="encoding.warning" class="text-(--warning)" :size="15" aria-hidden="true" />
        {{ reader.encoding }}<ChevronDown :size="13" />
      </button>
    </EncodingButton>
    <span v-else>{{ reader.encoding }}</span>
    <span v-if="reader.lineEnding">{{ reader.lineEnding }}</span>
  </span>
  <button class="toolbar-button" :aria-pressed="wrap" :title="t('reader.wrap')"
          :aria-label="t('reader.wrap')" @click="wrap = !wrap">
    <WrapText :size="18" />
  </button>
</template>

<style scoped>
.position-space {
  container-type: inline-size;
  display: flex;
  flex: 1;
  min-width: 0;
}

.position-space .position {
  min-width: 0;
  padding-inline: 8px;
  font-size: 13px;
  line-height: min(18px, var(--control-size) / 2);
  color: var(--accent);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-wrap: wrap;
  align-content: center;
  row-gap: 0;
  overflow-x: auto;
  justify-content: start;
  scrollbar-width: none;
}

.compact-coordinates, .compact-selection {
  display: none;
}

@container (width < 360px) {
  .coordinates { display: none; }
  .compact-coordinates { display: inline; }
}

@container (width < 300px) {
  .selection { display: none; }
  .compact-selection { display: inline; }
}

.toolbar-button[aria-pressed="true"] {
  color: var(--accent);
}

.format {
  /* Share extra room between the labels and their spacing as the bar grows. */
  --spacing: clamp(4px, (100cqi - 610px) / 8, 16px);
  display: none;
  min-width: 0;
  align-items: center;
  gap: min(12px, var(--spacing));
  margin-inline: var(--spacing);
  white-space: nowrap;
}

.encoding { flex: none; font-size: 13px; color: var(--accent); gap: 4px; }

@container (min-width: 610px) {
  /* Let the language name shorten before it crowds out the jump button. */
  .position-space { flex-basis: 8em; }
  .format { display: flex; }
}

.dialog.jump {
  width: min(360px, 100vw - 28px);
  max-height: 100dvh;
}

.jump-fields {
  display: flex;
  gap: 12px;
  margin-top: 16px;
}

.jump-summary {
  color: var(--muted);
  font-size: 14px;
  margin-top: 8px;
}

label {
  font-size: 14px;
  min-width: 0;
}

input {
  display: block;
  margin-top: 6px;
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--input-border);
  border-radius: 8px;
  font-size: 16px;
  outline-color: var(--accent);
}

.workspace-popover.jump {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 13px 8px;
  width: min(336px, 100vw - 16px);
  padding-bottom: 16px;
  font-size: 14px;
}

.workspace-popover .jump-summary {
  grid-area: 1 / 1 / 2 / -1;
  display: flex;
  align-items: center;
  min-height: var(--control-size);
  gap: 8px;
  margin: 0;
  padding-inline: 10px;
  border-bottom: 1px solid var(--border);
}

.jump-summary svg { flex: none; }
.jump-summary bdi {
  min-width: 0;
  flex: 1;
  font-weight: 650;
  color: var(--ink);
  overflow: hidden;
  white-space: pre;
  text-overflow: ellipsis;
}

.workspace-popover .jump-summary span { font-size: 13px; }

.workspace-popover .jump-fields {
  margin: 0 0 0 10px;
  gap: 16px;
}

.workspace-popover label {
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  gap: 10px;
  color: var(--muted);
}

.workspace-popover input {
  flex: 1;
  width: 6ch;
  min-width: 0;
  height: max(36px, var(--control-size));
  padding: 0 6px;
  margin: 0;
  text-align: center;
  color: var(--ink);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  outline: none;
}

.workspace-popover input::placeholder { color: var(--subtle); }
.workspace-popover input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 14%, transparent);
}

.go {
  color: var(--accent);
  font-weight: 600;
  padding-inline: 10px;
}
</style>
