<script setup lang="ts">
import { Check, ChevronLeft, Download, Ellipsis, LoaderCircle, Pencil, Plus, Save, Trash2, Upload, X } from '@lucide/vue'
import {
  DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DropdownMenuItem, DropdownMenuPortal,
  DropdownMenuRoot, DropdownMenuTrigger,
} from 'reka-ui'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  maxBackupNameLength, requestBackup, requestBackups, type Backup, type BackupChange, type BackupError,
} from '../api/backups'
import { session } from '../auth/session'
import { DialogContent, DropdownMenuContent } from '../overlays'
import BackupFile from './BackupFile.vue'
import ChangeSummary from './ChangeSummary.vue'
import { applyBackup, backupChanges, exportSettings, snapshot, validateBackup, type ImportedSettings } from './backup'

type Panel = 'export' | 'import' | 'preview' | 'save' | 'rename' | 'overwrite' | 'delete'
const emit = defineEmits<{ limit: [limit: number] }>()
const { t, locale } = useI18n()
const list = shallowRef<Backup[]>()
// Keep the last rows visible while reloading, but don't use stale names for overwrite decisions.
const displayedList = computed<Backup[] | undefined>(previous => list.value ?? previous)
const pending = shallowRef<AbortController>()
const listReady = computed(() => !!list.value && !pending.value)
const failure = ref<BackupError | 'unknownResult' | 'invalidBackup'>()
const notice = ref('')
const menu = ref<string>()
const panel = ref<Panel>()
const active = ref('')
const name = ref('')
const input = ref('')
const draft = shallowRef<ImportedSettings>()
const title = useTemplateRef('title')
const field = useTemplateRef('field')
const sections = computed(() => draft.value ? backupChanges(draft.value, panel.value === 'overwrite') : [])
const targetName = computed(() => name.value.trim())
const duplicate = computed(() => list.value?.some(item => item.name === targetName.value))
const filePanel = computed(() => panel.value === 'export' || panel.value === 'import')
const naming = computed(() => panel.value === 'save' || panel.value === 'rename')
const nameError = computed(() => {
  const target = targetName.value
  if ([...target].length > maxBackupNameLength) return t('backup.error.longName', { count: maxBackupNameLength })
  if (/[\p{Cc}\p{Cs}]/u.test(target)) return t('backup.error.invalidName')
  if (panel.value === 'rename' && target !== active.value && duplicate.value) return t('backup.error.duplicate')
})
const canSubmit = computed(() => listReady.value && (!naming.value ||
  (targetName.value && targetName.value !== active.value && !nameError.value)))
const canReturn = computed(() => panel.value === 'preview' && !active.value)
const listError = computed(() => {
  if (!failure.value || (panel.value && !filePanel.value && !canReturn.value)) return
  const reason = t('backup.error.' + failure.value)
  return !list.value && displayedList.value?.length ? t('backup.stale', { reason }) : reason
})
const heading = computed(() => {
  if (canReturn.value) return t('backup.reviewImport')
  return t('backup.title.' + panel.value, { name: active.value })
})
const date = computed(() => new Intl.DateTimeFormat(locale.value, {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
}))
let timer: ReturnType<typeof setTimeout>

function stop() {
  pending.value?.abort()
  pending.value = undefined
}
onBeforeUnmount(() => {
  clearTimeout(timer)
  stop()
})

async function request<T extends object>(send: (signal: AbortSignal) => Promise<T | BackupError>, writing = false) {
  if (pending.value) return
  if (session.state === 'expired') {
    failure.value = 'unauthenticated'
    session.requestLogin()
    return
  }
  if (list.value) failure.value = undefined
  const controller = new AbortController()
  pending.value = controller
  const result = await send(controller.signal)
  if (controller.signal.aborted) return
  pending.value = undefined
  if (typeof result !== 'string') return result
  if (result === 'unauthenticated') session.requestLogin()
  // A dropped response does not tell us whether a write was committed.
  if (writing && (result === 'connection' || result === 'unavailable')) {
    list.value = undefined
    failure.value = 'unknownResult'
  } else failure.value = result
}

async function load() {
  list.value = undefined
  const result = await request(signal => requestBackups(signal))
  if (result) {
    list.value = result
    failure.value = undefined
  }
}
void load()
watch(() => session.state, (state, previous) => {
  if (state === 'expired') {
    stop()
    failure.value = 'unauthenticated'
  } else if (previous === 'expired') void load()
})

function focus() {
  if (naming.value) {
    field.value?.focus()
    field.value?.select()
  } else title.value?.focus({ preventScroll: true })
}

function open(to: Panel, target = '') {
  notice.value = ''
  active.value = name.value = target
  if (to === 'export' || to === 'import') {
    // A pending backup read must not replace the file dialog. Let the initial list load.
    if (list.value) stop()
    input.value = to === 'export' ? exportSettings(false) : ''
  }
  panel.value = to
}

function close() {
  if (!filePanel.value && !canReturn.value) {
    // Stopping a write only stops waiting for its response.
    const refresh = pending.value || failure.value === 'unknownResult' || failure.value === 'missing'
    stop()
    if (list.value || refresh) failure.value = undefined
    if (refresh) void load()
  }
  panel.value = undefined
  draft.value = undefined
}

function back() {
  panel.value = 'import'
  nextTick(focus)
}

function preview(values: ImportedSettings) {
  draft.value = values
  panel.value = 'preview'
  nextTick(focus)
}

async function review(target: string, overwrite: boolean) {
  const data = await request(signal => requestBackup(signal, target))
  if (!data) return
  const validated = validateBackup(data)
  if ('error' in validated) {
    failure.value = 'invalidBackup'
    return
  }
  draft.value = validated.values
  open(overwrite ? 'overwrite' : 'preview', target)
  nextTick(focus)
}

function show(message: string) {
  clearTimeout(timer)
  notice.value = message
  timer = setTimeout(() => { notice.value = '' }, 2200)
}

function apply() {
  applyBackup(draft.value!, value => emit('limit', value))
  close()
  show(t('backup.applied'))
}

async function change() {
  if (!canSubmit.value) return
  const target = naming.value ? targetName.value : active.value
  if (panel.value === 'save' && duplicate.value) return review(target, true)
  const change: BackupChange = panel.value === 'rename'
    ? { action: 'rename', name: active.value, newName: target }
    : panel.value === 'delete'
      ? { action: 'delete', name: active.value }
      : { action: 'save', name: target, data: snapshot() }
  const result = await request(signal => requestBackups(signal, change), true)
  if (!result) return
  list.value = result
  close()
  if (change.action === 'save') show(t('backup.saved', { name: target }))
}
</script>

<template>
  <section class="local">
    <h4>{{ t('backup.local') }}</h4>
    <div class="actions">
      <button class="secondary-button" @click="open('export')"><Download :size="17" />{{ t('backup.title.export') }}</button>
      <button class="secondary-button" @click="open('import')"><Upload :size="17" />{{ t('backup.title.import') }}</button>
    </div>
  </section>
  <section :aria-busy="!!pending">
    <header class="section-head">
      <h4>{{ t('backup.server') }}</h4>
      <LoaderCircle v-if="pending && !panel" class="animate-spin" :size="16" />
      <button class="toolbar-button save" :disabled="!listReady" @click="open('save')">
        <Plus :size="17" />{{ t('backup.saveCurrent') }}
      </button>
    </header>
    <div v-if="listError" class="load-error">
      <span role="alert">{{ listError }}</span>
      <button class="toolbar-button" :disabled="!!pending" @click="load">{{ t(list ? 'backup.refreshList' : 'common.retry') }}</button>
    </div>
    <p v-else-if="list && !list.length" class="empty">{{ t('backup.empty') }}</p>
    <div v-for="item in displayedList" :key="item.name" class="saved">
      <div class="meta">
        <div class="name">{{ item.name }}</div>
        <time :datetime="new Date(item.savedAt).toISOString()">{{ date.format(item.savedAt) }}</time>
      </div>
      <button class="toolbar-button apply" :disabled="!listReady" @click="review(item.name, false)">{{ t('common.apply') }}</button>
      <DropdownMenuRoot :open="menu === item.name" @update:open="menu = $event ? item.name : undefined">
        <DropdownMenuTrigger class="toolbar-button more" :disabled="!listReady" :aria-label="item.name + ' ' + t('common.moreActions')">
          <Ellipsis :size="20" />
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent class="preference-menu saved-actions" align="end" :side-offset="3" :collision-padding="8"
                               @close-auto-focus="panel && $event.preventDefault()" @escape-key-down.prevent="menu = undefined">
            <DropdownMenuItem class="preference-item" @select="review(item.name, true)">
              <Save :size="16" />{{ t('backup.replace') }}
            </DropdownMenuItem>
            <DropdownMenuItem class="preference-item" @select="open('rename', item.name)">
              <Pencil :size="16" />{{ t('backup.rename') }}
            </DropdownMenuItem>
            <DropdownMenuItem class="preference-item danger" @select="open('delete', item.name)">
              <Trash2 :size="16" />{{ t('backup.delete') }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </div>
  </section>
  <div v-if="notice" role="status" class="feedback"><Check :size="15" />{{ notice }}</div>
  <DialogRoot v-if="panel" open @update:open="close">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog transfer" :class="{ form: filePanel, compact: naming || panel === 'delete' }"
                     :aria-describedby="undefined" :on-back="canReturn ? back : undefined" @open-auto-focus.prevent="focus">
        <header ref="title" class="top" tabindex="-1">
          <button v-if="canReturn" class="toolbar-button back" :aria-label="t('common.back')" @click="back"><ChevronLeft :size="20" /></button>
          <div class="heading">
            <DialogTitle>{{ heading }}</DialogTitle>
            <label v-if="panel === 'export'" class="modified-only">
              <input type="checkbox" @change="input = exportSettings(($event.target as HTMLInputElement).checked)">
              {{ t('backup.modifiedOnly') }}
            </label>
          </div>
          <DialogClose v-if="filePanel" class="toolbar-button close" :aria-label="t('common.close')"><X :size="20" /></DialogClose>
        </header>
        <BackupFile v-if="filePanel" v-model="input" :exporting="panel === 'export'" :title="heading" @preview="preview" />
        <template v-else>
          <p v-if="failure && !canReturn" role="alert" class="danger request-error">{{ t('backup.error.' + failure) }}</p>
          <template v-if="panel === 'preview' || panel === 'overwrite'">
            <ChangeSummary v-if="sections.length" :sections grouped show-rules />
            <p v-else class="same">{{ t('backup.same') }}</p>
            <footer>
              <DialogClose class="toolbar-button">{{ t(sections.length ? 'common.cancel' : 'common.close') }}</DialogClose>
              <button v-if="sections.length && panel === 'preview'" class="primary-button" @click="apply">{{ t('common.apply') }}</button>
              <button v-else-if="sections.length" class="primary-button" :disabled="!canSubmit" @click="change">{{ t('backup.overwrite') }}</button>
            </footer>
          </template>
          <form v-else @submit.prevent="change">
            <div v-if="naming" class="name-field">
              <input v-model="name" ref="field" :placeholder="t('backup.name')" :aria-label="t('backup.name')"
                     autocomplete="off" :aria-invalid="!!nameError" :disabled="!!pending">
            </div>
            <footer>
              <span v-if="naming" class="name-error danger" role="status">{{ nameError }}</span>
              <DialogClose type="button" class="toolbar-button">{{ t('common.cancel') }}</DialogClose>
              <button class="primary-button" type="submit" :class="{ remove: panel === 'delete' }" :disabled="!canSubmit">
                {{ t(panel === 'delete' ? 'backup.delete' : panel === 'save' && duplicate ? 'backup.confirmOverwrite' : 'backup.save') }}
              </button>
            </footer>
          </form>
        </template>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
h4 { font-weight: 650; line-height: 1.4; }
.local { padding-block: 9px 26px; border-bottom: 1px solid var(--border); }
.actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 16px; }
.actions button { flex: 1 0 auto; width: auto; padding-inline: 12px; height: 44px; margin: 0; font-size: 15px; font-weight: 500; }
.actions svg { color: var(--muted); }
.section-head { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 8px; margin: 14px -8px 2px 0; }
.save { margin-left: auto; gap: 5px; }
.save, .apply { color: var(--accent); font-size: 15px; }
.saved { display: flex; align-items: center; gap: 5px; padding-block: 13px; min-height: 72px; }
.more { margin-right: -10px; }
.saved + .saved { border-top: 1px solid var(--border); }
.meta { flex: 1; min-width: 0; }
.name, .feedback, h2 { white-space: pre-wrap; }
.name { font-size: 16px; line-height: 1.4; overflow-wrap: anywhere; }
.meta time { display: block; margin-top: 3px; color: var(--muted); font-size: 13px; }
.more[data-state=open] { background: var(--soft); color: var(--accent); }
.danger { color: var(--error); }
.load-error { display: flex; flex-wrap: wrap; align-items: center; color: var(--error); }
.load-error button { color: var(--accent); }
.request-error, .same { padding: 0 var(--inset) 10px; }
button:disabled { cursor: default; opacity: .5; }
.empty, .same { color: var(--muted); margin-block: 12px 16px; }
:global(.preference-menu.saved-actions) { z-index: 25; max-width: calc(100vw - 16px); }
.feedback {
  position: sticky;
  bottom: 4px;
  margin: 18px auto 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--notice-bg);
  font-size: 14px;
  width: fit-content;
  overflow-wrap: anywhere;
  box-shadow: var(--shadow);
  color: var(--ink);
}
.feedback svg { flex: none; color: var(--accent); }

.dialog-overlay { backdrop-filter: blur(1px); }
.transfer {
  display: flex;
  flex-direction: column;
  width: min(480px, 100vw - 32px);
  height: max-content;
  max-height: min(90dvh, 700px);
  --inset: clamp(18px, 5vw, 26px);
}
.transfer.form { width: min(580px, 100vw - 28px); }
.transfer.compact { width: min(420px, 100vw - 28px); }
.top { display: flex; align-items: flex-start; padding: 21px var(--inset) 14px; gap: 6px; outline: none; }
.heading { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 14px; }
.modified-only { display: flex; align-items: center; gap: 7px; cursor: pointer; font-size: 14px; min-height: 44px; margin-block: -9px; }
.modified-only input { width: 17px; height: 17px; accent-color: var(--accent); cursor: pointer; }
h2 { overflow-wrap: anywhere; font-size: 18px; line-height: 1.4; font-weight: 650; max-height: 21dvh; overflow-y: auto; }
.back { flex: none; margin: -9px -2px -9px -12px; }
.close { flex: none; margin: -9px -12px -9px auto; }
.name-field { padding: 3px var(--inset) 0; }
.name-field input {
  width: 100%;
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--input-border);
  background: var(--surface);
  font-size: 16px;
}
.name-field input:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
.name-field input { height: 44px; }
.name-error { flex: 1; min-width: 0; font-size: 13px; line-height: 17px; max-height: 40px; overflow-y: auto; }
footer {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  align-items: center;
  padding: 12px var(--inset) 16px;
}
.summary + footer { border-top: 1px solid var(--border); }
footer button { margin: 0; font-size: 15px; min-width: 80px; width: auto; height: 42px; }
footer .primary-button { padding-inline: 16px; }
.primary-button.remove { background: var(--error); color: var(--on-accent); }
</style>
