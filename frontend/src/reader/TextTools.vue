<script setup lang="ts">
import { ChevronDown, GalleryVertical, TriangleAlert, WrapText, X } from '@lucide/vue'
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
import SegmentSlider from './segments/SegmentSlider.vue'
import type SegmentView from './segments/SegmentView.vue'

const props = defineProps<{
  wide: boolean
  reader: InstanceType<typeof SourceView> | InstanceType<typeof SegmentView>
  name: string
  encoding?: EncodingControl
}>()
const { t, n } = useI18n()
const lineInput = useTemplateRef('lineInput')
const segment = computed(() => 'segment' in props.reader ? props.reader.segment : undefined)
const partial = computed(() => segment.value?.partial ? t('reader.segment.partial') : undefined)
const positionText = computed(() => props.reader.cursor ? t('reader.position', { ...props.reader.cursor }) : '')
const title = computed(() => t(segment.value ? 'reader.segment.jumpTitle' : 'reader.jump.title'))
const selectionText = computed(() => props.reader.selected ? t('reader.selectedCharacters', props.reader.selected) : '')
const targetLine = ref('')
const targetColumn = ref('')
const invalid = ref(false)
const summary = computed(() => {
  if (invalid.value) return t('reader.jump.outOfRange')
  const count = props.reader.lineCount
  return count ? t('reader.jump.lines', { count: segment.value ? n(count) : count }, count) : ''
})
let jumped = false

function showJump(event: Event) {
  jumped = false
  targetLine.value = props.reader.cursor ? String(props.reader.cursor.line) : ''
  targetColumn.value = ''
  invalid.value = false
  if (!segment.value) {
    event.preventDefault()
    nextTick(() => lineInput.value?.select())
  }
}

function jumpPercent(value: number, close: () => void) {
  segment.value!.percent(value)
  jumped = true
  close()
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
        <button class="toolbar-button position" :title :aria-label="title"
                :aria-description="[partial, segment?.place, positionText, selectionText].filter(Boolean).join(' ')">
          <span v-if="segment" class="place">
            <GalleryVertical v-if="partial" :size="15" aria-hidden="true"><title>{{ partial }}</title></GalleryVertical>
            {{ segment.place }}
          </span>
          <template v-if="reader.cursor">
            <span v-if="!segment" class="coordinates">{{ positionText }}</span>
            <span :class="{ 'compact-coordinates': !segment }">{{ reader.cursor.line }}:{{ reader.cursor.column }}</span>
          </template>
          <template v-if="reader.selected">
            <span class="selection">{{ selectionText }}</span>
            <span class="compact-selection">{{ t('reader.selectedShort', reader.selected) }}</span>
          </template>
        </button>
      </template>
      <template #default="{ popover, close }">
        <form class="jump" :class="{ segmented: segment, 'panel panel-body': !popover && !segment }"
              @submit.prevent="jump(close)">
          <header v-if="popover || segment" class="jump-heading">
            <template v-if="popover">
              <component :is="fileIcon(reader.path)" :size="16" aria-hidden="true" />
              <bdi :title="displayPath(reader.path)">{{ name }}</bdi>
            </template>
            <DialogTitle v-else>{{ title }}</DialogTitle>
            <button v-if="segment && !reader.cursor" type="button" class="calculate" @click="segment.resolve(); close()">
              {{ t('reader.segment.calculate') }}
            </button>
            <span v-else-if="!segment || !invalid" aria-live="polite" :class="{ 'text-(--error)': invalid }">{{ summary }}</span>
            <DialogClose v-if="!popover" class="toolbar-button dismiss" type="button" :aria-label="t('common.close')">
              <X :size="19" />
            </DialogClose>
          </header>
          <DialogTitle v-else class="font-semibold">{{ title }}</DialogTitle>
          <SegmentSlider v-if="segment" :percentage="segment.percentage" @jump="jumpPercent($event, close)" />
          <div class="jump-fields" @input="invalid = false">
            <label>{{ t('reader.jump.line') }}
              <input ref="lineInput" v-model="targetLine" required pattern="[0-9]+" inputmode="numeric"
                     @focus="segment && lineInput?.select()">
            </label>
            <label>{{ t('reader.jump.column') }}
              <input v-model="targetColumn" placeholder="1" pattern="[0-9]+" inputmode="numeric">
            </label>
          </div>
          <template v-if="popover || segment">
            <button class="toolbar-button go" type="submit">{{ t('common.go') }}</button>
            <span v-if="segment && invalid" class="invalid" role="alert">{{ summary }}</span>
          </template>
          <template v-else>
            <div class="jump-summary" aria-live="polite">
              <span :class="{ 'text-(--error)': invalid }">{{ summary }}</span>
            </div>
            <div class="flex gap-3">
              <DialogClose class="secondary-button" type="button">{{ t('common.cancel') }}</DialogClose>
              <button class="primary-button" type="submit">{{ t('common.go') }}</button>
            </div>
          </template>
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

.place { display: inline-flex; align-items: center; gap: 5px; }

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

.jump-heading {
  grid-area: 1 / 1 / 2 / -1;
  display: flex;
  align-items: center;
  min-height: var(--control-size);
  gap: 8px;
  color: var(--muted);
  font-size: 14px;
  padding-inline: 10px;
  border-bottom: 1px solid var(--border);
}

.jump-heading svg { flex: none; }
.jump-heading bdi, .jump-heading h2 {
  min-width: 0;
  flex: 1;
  font-weight: 650;
  color: var(--ink);
  overflow: hidden;
  white-space: pre;
  text-overflow: ellipsis;
}

.workspace-popover .jump-heading span, .workspace-popover .calculate { font-size: 13px; }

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

.jump.segmented {
  --inset: 20px;
  --field: max(36px, var(--control-size));
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: 0 14px;
  width: min(380px, 100vw - 28px);
  max-height: calc(100dvh - 28px);
  padding: 0 var(--inset) 20px;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.workspace-popover.segmented {
  --inset: 16px;
  width: min(352px, 100vw - 20px);
  max-height: var(--reka-popover-content-available-height);
  padding-bottom: 16px;
  font-size: 14px;
}

.segmented .jump-heading { margin-inline: calc(-1 * var(--inset)); padding: 4px var(--inset); }
.dialog .jump-heading { padding-block: 6px 5px; }
.dialog .jump-heading h2 { font-size: 17px; }
.dismiss { margin-inline: -3px -11px; }
.calculate {
  min-height: var(--control-size);
  margin-inline-end: -8px;
  padding-inline: 8px;
  border-radius: 7px;
  color: var(--accent);
  font-weight: 500;
}
@media (hover: hover) {
  .calculate:hover { background: var(--soft); }
}

.segmented .jump-fields {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
  gap: 14px;
  margin: 14px 0 0;
  color: var(--muted);
}
.segmented .jump-fields input { height: var(--field); color: var(--ink); }
.dialog.segmented input { padding-inline: 8px; }
.segmented .go { min-height: var(--field); margin-right: -8px; padding-inline: 8px; font-size: inherit; }
.invalid { grid-column: 1 / -1; margin-top: 10px; font-size: 14px; color: var(--error); }
</style>
