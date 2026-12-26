<script setup lang="ts">
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, ChevronRight, FileText, Link2, X } from '@lucide/vue'
import {
  DialogTitle, DropdownMenuItemIndicator, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuRoot, DropdownMenuTrigger,
} from 'reka-ui'
import { computed, inject, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from '../files/directory'
import { DropdownMenuContent } from '../overlays'
import { associations, setLanguage, temporaryLanguages } from '../preferences/associations'
import { openSettingsKey } from '../preferences/settings'
import LanguageList from './LanguageList.vue'
import type { LanguageMode } from './syntax'

const props = defineProps<{ popover?: boolean; file?: LanguageMode; pattern?: string; fromInfo?: boolean }>()
const emit = defineEmits<{ close: []; back: [] }>()
const { t } = useI18n()
const openSettings = inject(openSettingsKey)!
const editor = ref(!props.file)
const scopes = ['path', 'filename', 'extension'] as const
type Scope = typeof scopes[number]
const menuOpen = ref(false)
const scope = ref<Scope>(scopeOf(props.pattern || '*.'))
const target = ref(props.pattern ?? '')
const chosen = ref(associations.value.get(target.value) ?? '')
const pattern = computed(() => {
  if (props.file) return scope.value === 'filename' ? props.file.name : props.file[scope.value]
  return scope.value === 'extension' ? '*.' + target.value.replace(/^\*?\./, '') : target.value
})
const valid = computed(() => {
  const key = pattern.value
  if (scope.value === 'path') {
    return key.startsWith('/') && key.slice(1).split('/').every(part => part && part !== '.' && part !== '..')
  }
  const value = scope.value === 'extension' ? key.slice(2) : key
  return !!value && !/[/*?]/.test(value) && value !== '.' && value !== '..' &&
    (scope.value !== 'extension' || !value.endsWith('.'))
})
const existing = computed(() => valid.value ? associations.value.get(pattern.value) : undefined)
const title = computed(() => {
  if (!editor.value) return t('modes.choose')
  if (props.file) return t('modes.association')
  return t(props.pattern ? 'modes.edit' : 'modes.add')
})
const back = computed(() => {
  if (editor.value && props.file) return () => { editor.value = false }
  if (props.fromInfo) return () => emit('back')
})
defineExpose({ back })

function scopeOf(key: string): Scope {
  if (key.startsWith('/')) return 'path'
  return key.startsWith('*.') ? 'extension' : 'filename'
}

function changeScope(next: Scope) {
  if (editor.value && next === scope.value) return
  scope.value = next
  target.value = ''
  if (props.file) chosen.value = existing.value ?? props.file.language
}

function edit(file: LanguageMode) {
  changeScope(scopeOf(file.pattern || file.extension || file.name))
  editor.value = true
}

function select(mode: string) {
  if (editor.value) chosen.value = mode
  else {
    setLanguage(temporaryLanguages, props.file!.path, mode)
    emit('close')
  }
}

function save() {
  setLanguage(associations, pattern.value, chosen.value, props.pattern)
  if (props.file?.manual) setLanguage(temporaryLanguages, props.file.path)
  emit('close')
}

function remove() {
  setLanguage(associations, pattern.value)
  emit('close')
}

function manage() {
  emit('close')
  nextTick(() => openSettings('associations'))
}

const notice = computed(() => {
  const { file } = props
  const matched = file?.pattern && scopeOf(file.pattern)
  if (matched === 'path' && scope.value !== 'path') return t('modes.keepPath')
  if (matched === 'filename' && scope.value === 'extension') return t('modes.keepFilename')
  if (!file && existing.value && pattern.value !== props.pattern) return t('modes.replace')
})
</script>

<template>
  <section class="mode-panel" :class="{ rule: editor, popover }">
    <header>
      <button v-if="back" class="toolbar-button back" :aria-label="t('common.back')" @click="back"><ArrowLeft :size="19" /></button>
      <component :is="popover ? 'h2' : DialogTitle">{{ title }}</component>
      <button v-if="editor && file" class="toolbar-button manage" aria-haspopup="dialog" @click="manage">
        {{ t('modes.manage') }}<ArrowUpRight :size="14" aria-hidden="true" />
      </button>
      <button class="toolbar-button" :aria-label="t('common.close')" @click="emit('close')"><X :size="19" /></button>
    </header>
    <div class="target-row">
      <div v-if="file" class="file-line">
        <FileText :size="15" />
        <span :class="{ path: editor && scope === 'path' }" :title="displayPath(editor ? pattern : file.path)">
          <bdi>{{ displayPath(editor ? pattern : file.name) }}</bdi>
        </span>
      </div>
      <label v-else class="pattern">
        <input v-model="target" :aria-label="t('modes.' + scope)"
               :placeholder="scope === 'extension' ? '*.jsonc' : scope === 'path' ? '/path/to/config' : 'Containerfile'"
               :title="target" autocapitalize="none" :spellcheck="false">
      </label>
      <DropdownMenuRoot v-if="editor" v-model:open="menuOpen">
        <DropdownMenuTrigger class="scope">
          {{ t('modes.' + scope) }}<ChevronDown :size="16" />
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent class="preference-menu setting-menu" align="end" :side-offset="5" :collision-padding="8"
                               @escape-key-down.prevent="menuOpen = false">
            <DropdownMenuRadioGroup :model-value="scope" :aria-label="t('modes.association')">
              <template v-for="item in scopes" :key="item">
                <DropdownMenuRadioItem v-if="item !== 'extension' || !file || file.extension"
                                       class="preference-item" :value="item" @select="changeScope(item)">
                  {{ t('modes.' + item) }}
                  <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
                </DropdownMenuRadioItem>
              </template>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </div>
    <LanguageList :key="Number(editor)" :selected="editor ? chosen : file?.manual || ''"
                  :file="editor ? undefined : file" @select="select" />
    <footer v-if="editor">
      <p v-if="notice">{{ notice }}</p>
      <div class="actions">
        <button v-if="existing && (file || pattern === props.pattern)" class="delete" @click="remove">
          {{ t('modes.remove') }}
        </button>
        <button v-else class="cancel" @click="back ? back() : emit('close')">{{ t('common.cancel') }}</button>
        <button class="primary-button" :disabled="!valid || !chosen" @click="save">{{ t('modes.save') }}</button>
      </div>
    </footer>
    <footer v-else-if="file">
      <button class="associate" @click="edit(file)">
        <Link2 :size="17" />{{ t('modes.configure') }}<ChevronRight :size="17" />
      </button>
    </footer>
  </section>
</template>

<style scoped>
.mode-panel {
  --inset: 20px; --row: 44px; --field: 42px;
  display: flex; flex-direction: column; padding: 0;
  width: min(432px, 100vw - 28px);
  height: min(554px, 100dvh - 32px);
  max-height: calc(100dvh - 32px);
  overflow: hidden;
  color: var(--ink);
  text-align: left;
  font-size: 15px;
}
.mode-panel.dialog { height: min(554px, 100dvh - 32px); }
.mode-panel.popover {
  --inset: 16px; --row: max(36px, var(--control-size)); --field: 36px;
  width: min(388px, 100vw - 24px); height: min(475px, var(--reka-popover-content-available-height));
}
header, .file-line, .target-row, .actions, .associate, .pattern { display: flex; align-items: center; }
header { padding: 6px calc(var(--inset) - 10px) 2px var(--inset); }
h2 { font-size: 17px; font-weight: 650; margin-inline-end: auto; line-height: 1.25; }
.popover h2 { font-size: 16px; }
.manage { flex: none; padding-inline: 3px; gap: 2px; font-size: 13px; color: var(--accent); }
.back { margin-inline: -10px 5px; }
.target-row { min-height: max(36px, var(--control-size)); margin-bottom: 10px; padding-inline: var(--inset); gap: 10px; }
.file-line { flex: 1; min-width: 0; color: var(--muted); font-size: 14px; gap: 7px; }
.file-line svg { flex: none; }
.file-line span { white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.file-line .path { direction: rtl; text-align: left; }
.scope {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
  gap: 8px;
  min-height: var(--field);
  min-width: 7rem;
  padding: 4px 10px;
  border: 1px solid var(--input-border);
  border-radius: 8px;
  font-size: 14px;
}
.scope svg { color: var(--muted); }
.scope[data-state="open"] { border-color: var(--accent); }
.pattern {
  flex: 1;
  min-width: 0;
  min-height: var(--field);
  padding: 4px 11px;
  border: 1px solid var(--input-border);
  border-radius: 8px;
  font: 14px/1.45 ui-monospace, monospace;
}
.pattern input { min-width: 0; width: 100%; outline: none; }
.pattern:focus-within { border-color: var(--accent); }
footer { flex: none; border-top: 1px solid var(--border); }
.associate { width: calc(100% - 16px); margin: 5px 8px; border-radius: 8px; min-height: var(--row);
  gap: 9px; padding: 0 calc(var(--inset) - 6px); color: var(--accent); font-weight: 550; }
.associate svg:last-child { margin-left: auto; }
.actions { justify-content: space-between; gap: 12px; padding: 8px var(--inset) 10px; }
.actions button { min-height: var(--field); }
.actions .delete { color: var(--error); }
.actions .cancel { color: var(--muted); }
.actions .primary-button { width: auto; margin: 0; padding-inline: 25px; font-size: 15px; border-radius: 9px; }
footer p { padding: 8px var(--inset) 0; color: var(--muted); font-size: 13px; }
@media (hover: hover) {
  .associate:hover { background: var(--soft); }
  .actions .delete:hover, .actions .cancel:hover { text-decoration: underline; }
}
@media (pointer: coarse) { .pattern input { font-size: 16px; } }
@media (height < 455px) {
  .mode-panel { --row: 36px; --field: 34px; }
  header { padding-block: 0; }
  header .toolbar-button { min-height: 36px; }
  .target-row { margin-bottom: 7px; }
}
</style>
