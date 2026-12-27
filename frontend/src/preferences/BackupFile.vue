<script setup lang="ts">
import { Check, CircleAlert, Copy, Download, FileJson } from '@lucide/vue'
import { PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { copyText } from '../clipboard'
import { PopoverContent } from '../overlays'
import BackupJson from './BackupJson.vue'
import { parseBackup, type ImportedSettings, type Validation } from './backup'

const props = defineProps<{ exporting: boolean; title: string }>()
const input = defineModel<string>({ required: true })
const emit = defineEmits<{ preview: [values: ImportedSettings] }>()
const { t } = useI18n()
const file = useTemplateRef('file')
const editor = useTemplateRef('editor')
const copied = ref<boolean>()
const detailOpen = ref(false)
const validation = shallowRef<Validation>()
const fileError = ref<'readFailed' | 'emptyFile'>()
const error = computed(() => validation.value && 'error' in validation.value ? validation.value : undefined)
const problem = computed(() => fileError.value ?? error.value?.error)
const valid = computed(() => validation.value && 'values' in validation.value)
let timer: ReturnType<typeof setTimeout>
let reading: File | undefined

// The previous draft is still available when returning from the change list.
if (!props.exporting && input.value) validation.value = parseBackup(input.value)
if (props.exporting) watch(input, () => { copied.value = undefined })

function edit(text: string) {
  input.value = text
  reading = undefined
  fileError.value = undefined
  validation.value = undefined
  clearTimeout(timer)
  if (text.trim()) timer = setTimeout(() => { validation.value = parseBackup(text) }, 200)
}

function preview() {
  if (validation.value && 'values' in validation.value) emit('preview', validation.value.values)
}

async function fromFile() {
  const chosen = file.value!.files?.[0]
  if (!chosen) return
  file.value!.value = ''
  clearTimeout(timer)
  validation.value = undefined
  fileError.value = undefined
  reading = chosen
  try {
    const text = await chosen.text()
    if (reading !== chosen) return
    input.value = text
    if (!text.trim()) {
      fileError.value = 'emptyFile'
      return
    }
    validation.value = parseBackup(text)
    preview()
  } catch {
    if (reading === chosen) fileError.value = 'readFailed'
  }
}

onBeforeUnmount(() => {
  clearTimeout(timer)
  reading = undefined
})

async function copy() {
  const text = input.value
  const ok = await copyText(text)
  if (input.value !== text) return
  copied.value = ok
  if (!ok) editor.value?.select()
}

function download() {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([input.value], { type: 'application/json' }))
  link.download = 'porthole-settings.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
</script>

<template>
  <div class="json">
    <BackupJson ref="editor" :model-value="input" :readonly="exporting" :label="title"
                :hint="t(exporting ? 'backup.noChanges' : 'backup.paste')"
                @update:model-value="edit" />
  </div>
  <footer v-if="exporting">
    <button class="toolbar-button utility" :disabled="!input" @click="copy">
      <component :is="copied ? Check : Copy" :size="17" />
      {{ t(copied ? 'backup.copied' : copied === false ? 'backup.selected' : 'backup.copy') }}
    </button>
    <button class="primary-button" :disabled="!input" @click="download"><Download :size="16" />{{ t('backup.download') }}</button>
  </footer>
  <footer v-else class="import-actions">
    <input ref="file" type="file" hidden accept=".json,application/json" @change="fromFile">
    <button class="toolbar-button utility" @click="file?.click()"><FileJson :size="17" />{{ t('backup.choose') }}</button>
    <div class="status" role="status">
      <PopoverRoot v-if="problem" v-model:open="detailOpen">
        <PopoverTrigger class="message" :aria-label="t('backup.error.' + problem)">
          <CircleAlert :size="16" /><span>{{ t('backup.error.' + problem) }}</span>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent class="backup-error-detail" side="top" :side-offset="5" :collision-padding="12"
                          @open-auto-focus.prevent @escape-key-down.prevent="detailOpen = false">
            {{ t('backup.error.' + problem) }}
            <code v-if="error?.key" class="block mt-1 text-(--ink)">{{ error.key }}</code>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
      <div v-else-if="valid" class="message">
        <Check :size="16" /><span>{{ t('backup.valid') }}</span>
      </div>
    </div>
    <button class="primary-button" :disabled="!valid" @click="preview">{{ t('backup.review') }}</button>
  </footer>
</template>

<style scoped>
.json { display: flex; flex-direction: column; min-height: 0; padding: 3px var(--inset); }
footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px var(--inset) 16px;
}
footer button { margin: 0; font-size: 15px; width: auto; height: 42px; }
.primary-button { padding-inline: 16px; }
footer button:disabled { opacity: .5; cursor: default; }
.utility { color: var(--accent); margin-left: -9px; gap: 6px; justify-content: flex-start; }
.import-actions {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  container-type: inline-size;
}
.import-actions .utility { justify-self: start; padding-right: 2px; white-space: nowrap; }
.import-actions .primary-button { justify-self: end; }
.status { min-width: 0; color: var(--muted); }
.status .message {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  height: 44px;
  gap: 5px;
  font-size: 13px;
  line-height: 20px;
}
.status button { color: var(--error); }
:global(.backup-error-detail) {
  z-index: 26;
  max-width: min(360px, 100vw - 32px);
  padding: 9px 14px;
  font-size: 14px;
  overflow-wrap: anywhere;
  color: var(--error);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 4px 24px rgb(0 13 40 / 18%);
}
@container (width < 25rem) {
  .message:lang(en) span { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
}
@container (width < 19rem) {
  .message span { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
}
@container (width < 17rem) {
  .import-actions .utility:lang(en) { padding-left: 4px; }
}
</style>
