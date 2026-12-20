<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { readFile, type FileContent, type UnsupportedFile } from '../api/file'
import { readDiff, type Change, type Comparison, type DiffScope, type DiffSide, type Repository } from '../api/git'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'
import { DialogContent } from '../overlays'
import { fileError } from '../reader/reader'
import UnsupportedView from '../reader/UnsupportedView.vue'
import { changeMarks } from './changeRows'

const props = defineProps<{ repository: Repository; scope?: DiffScope; change: Change }>()
const emit = defineEmits<{ close: []; failed: [reason: string] }>()
const { t } = useI18n()
const result = shallowRef<Comparison>()
const file = shallowRef<FileContent | UnsupportedFile>()
const location = { root: props.repository.root, path: props.change.path }
const error = ref('')
const retry = ref(0)
const previousFocus = document.activeElement
const ready = computed(() => props.repository.access === 'trusted' &&
  (session.state === 'authenticated' || session.state === 'disabled'))

function restoreFocus() {
  if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
}

watch([ready, retry], async ([active], _, cleanup) => {
  if (!active || result.value || file.value) return
  const controller = new AbortController()
  const { signal } = controller
  cleanup(() => controller.abort())
  error.value = ''
  if (props.change.conflict) {
    // A conflict has no ordinary two-sided diff. Its disk file can be outside the opened folder.
    try {
      const value = await readFile(location, signal)
      if (signal.aborted || value === 'notModified') return
      if (value === 'unauthenticated') emit('failed', value)
      else if (typeof value === 'string') error.value = fileError(value)
      else file.value = value
    } catch (cause) {
      if (!signal.aborted) throw cause
    }
    return
  }
  const diff = await readDiff(props.repository, props.scope!, location.path, signal)
  if (signal.aborted) return
  if (typeof diff === 'string') {
    if (diff !== 'unauthenticated') error.value = 'git.error.' + (diff === 'readFailed' ? 'diffFailed' : diff)
    emit('failed', diff)
  } else {
    result.value = diff
  }
}, { immediate: true })

function label(side: DiffSide) {
  if (side.source === 'head' && !side.commit) return t('git.unborn')
  const version = (side.mode === '160000' ? side.id : side.commit || side.id)?.slice(0, 8)
  const source = t('git.diff.' + side.source)
  return version ? source + ' ' + version : source
}

const patch = computed(() => result.value?.hunks.map(h => {
  const header = `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n`
  return header + h.lines.map(line => line.endsWith('\n') ? line : line + '\n\\ No newline at end of file\n').join('')
}).join(''))
</script>

<template>
  <DialogRoot open @update:open="open => { if (!open) emit('close') }">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog diff" @close-auto-focus.prevent="restoreFocus">
        <DialogClose class="float-right text-(--accent)">{{ t('common.close') }}</DialogClose>
        <DialogTitle class="font-bold text-(--temporary-color)">{{ t('git.temporary') }}</DialogTitle>
        <DialogDescription class="mt-1 flex flex-wrap gap-x-1">
          <template v-if="scope !== 'untracked'">{{ t(change.conflict ? 'git.diff.worktree' : 'git.' + scope) }}</template>
          <span v-for="mark in changeMarks(change)" :key="mark" class="git-mark" :data-kind="mark">
            {{ t('git.kind.' + mark) }}
          </span>
          <bdi v-if="result && result.old.path !== result.new.path">{{ displayPath(result.old.path) }} → </bdi>
          <bdi>{{ displayPath(location.path) }}</bdi>
        </DialogDescription>
        <p v-if="repository.access !== 'trusted'" role="status">{{ t('git.error.untrusted') }}</p>
        <template v-if="result">
          <p>{{ label(result.old) }} → {{ label(result.new) }}</p>
          <p v-if="result.old.mode !== result.new.mode || result.new.mode === '120000'">
            {{ result.old.mode || '–' }} → {{ result.new.mode || '–' }}
          </p>
          <template v-if="result.kind === 'text'">
            <p>+{{ result.added }} −{{ result.deleted }}</p>
            <pre v-if="patch" dir="ltr">{{ patch }}</pre>
          </template>
          <p v-else>{{ t('git.diff.' + result.kind) }}</p>
        </template>
        <pre v-else-if="file && 'text' in file" dir="ltr">{{ file.text }}</pre>
        <div v-else-if="file" class="flex h-[55dvh]"><UnsupportedView :location="location" :file="file" /></div>
        <button v-else-if="session.state === 'expired'" class="retry" @click="session.requestLogin">
          {{ t('auth.signInAgain') }}
        </button>
        <p v-else-if="error" role="alert">
          {{ t(error) }}
          <button v-if="error !== 'git.error.gone'" class="retry" @click="retry++">{{ t('common.retry') }}</button>
        </p>
        <LoaderCircle v-else-if="ready" :size="18" class="mt-2 animate-spin" role="status" :aria-label="t('git.diff.loading')" />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.diff {
  --temporary-color: light-dark(#bc009d, #ff70e8);
  width: min(800px, 100% - 28px);
  height: fit-content;
  max-height: calc(100dvh - 28px);
  padding: 14px;
  overflow: auto;
  border: 2px solid var(--temporary-color);
  font-size: 13px;
  overflow-wrap: anywhere;
}
pre { max-height: 55dvh; overflow: auto; background: var(--soft); }
</style>
