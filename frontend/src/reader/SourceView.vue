<script setup lang="ts">
import { Check, Ellipsis, Info, LocateFixed, RefreshCw, TriangleAlert, WrapText, X } from '@lucide/vue'
import {
  DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger,
} from 'reka-ui'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { FileContent } from '../api/file'
import FileActions from '../files/FileActions.vue'
import { absolutePath, displayPath } from '../files/directory'
import { actionAnchor, formatSize, modifiedDate } from '../files/display'
import { useNotices } from '../notices'
import { DialogContent } from '../overlays'
import SourceEditor from './SourceEditor.vue'
import { restorePosition, sourceDocument, type InitialPosition, type ViewPosition } from './editor'
import { fileError, wrap, type ReadingTarget, type Source } from './reader'
import { detectLanguage } from './syntax'

const props = defineProps<{
  root: string
  source: Source
  file: FileContent
  target?: ReadingTarget
  refreshing: boolean
  refreshed: boolean
  tools?: HTMLElement | null
}>()
const emit = defineEmits<{
  locate: []
  split: []
  refresh: []
  jump: [before: ViewPosition, after: ViewPosition]
}>()
const { t } = useI18n()
const notices = useNotices()
const editor = useTemplateRef('editor')
defineExpose({
  path: props.source.path,
  snapshot: () => editor.value?.snapshot(),
  position: () => editor.value?.position(),
})
const lineInput = useTemplateRef('lineInput')
const line = ref(1)
const column = ref(1)
const selected = ref(0)
const positionText = computed(() => t('reader.position', { line: line.value, column: column.value }))
const selectionText = computed(() => selected.value ? t('reader.selectedCharacters', selected.value) : '')
const actions = shallowRef<{ anchor?: DOMRect }>()
const jumping = ref(false)
const targetLine = ref('')
const targetColumn = ref('')
const invalid = ref(false)
const location = { root: props.root, path: props.source.path }
const path = absolutePath(location)
const separator = path.lastIndexOf('/')
const name = displayPath(path.slice(separator + 1))
const directory = displayPath(path.slice(0, separator) || '/')
const text = computed(() => props.file.text)
const content = computed(() => sourceDocument(text.value))
const syntax = computed(() => detectLanguage(location.path, content.value.doc.line(1).text))
const language = computed(() => syntax.value?.name || t('reader.info.plainText'))
const lineEnding = computed(() => {
  const { newline } = content.value
  if (newline === 'none') return ''
  return newline === 'mixed' ? t('reader.info.mixed') : newline
})
const refreshTitle = computed(() => props.source.refreshError
  ? t('reader.stale', { reason: t(fileError(props.source.refreshError)) }) : t('reader.refresh'))
const initial = shallowRef<InitialPosition>()
const viewport = shallowRef<ViewPosition>()

watch(content, document => {
  // The old editor is still mounted here, including any reading done during the request.
  const position = editor.value?.snapshot() ?? props.source.position
  viewport.value = position && 'top' in position ? position : undefined
  initial.value = position && 'top' in position ? undefined : restorePosition(position, document)
  props.source.position = undefined
  if (document.limitedTabs.size) notices.show('tabs', { message: 'reader.narrowTabs' })
}, { immediate: true })
onBeforeUnmount(() => {
  props.source.position = editor.value?.snapshot()
})
let jumped = false

function position(row: number, col: number, count: number) {
  line.value = row
  column.value = col
  selected.value = count
}

function showJump(event: Event) {
  event.preventDefault()
  jumped = false
  targetLine.value = String(line.value)
  targetColumn.value = ''
  invalid.value = false
  nextTick(() => lineInput.value?.select())
}

function jump() {
  const before = editor.value!.position()
  if (!editor.value!.jump(Number(targetLine.value), Number(targetColumn.value || 1))) {
    invalid.value = true
    return
  }
  emit('jump', before, editor.value!.position())
  jumped = true
  jumping.value = false
}

function afterJump(event: Event) {
  if (!jumped) return
  event.preventDefault()
  editor.value?.focus()
}
</script>

<template>
  <section class="source-view">
    <SourceEditor ref="editor" :key="text" :source="content" :initial="initial" :viewport="viewport" :syntax="syntax" :wrap="wrap"
                  :target="target"
                  @position="position"
                  @syntax-error="notices.show('syntax', { message: 'reader.error.syntax' })" />
    <Teleport v-if="tools" :to="tools">
      <footer class="tools density-aware">
        <DialogRoot v-model:open="jumping">
          <div class="position-space">
            <DialogTrigger class="toolbar-button position"
                           :title="t('reader.jump.title')" :aria-label="t('reader.jump.title')"
                           :aria-description="selected ? positionText + ' ' + selectionText : positionText">
              <span class="coordinates">{{ positionText }}</span>
              <span class="compact-coordinates">{{ line }}:{{ column }}</span>
              <template v-if="selected">
                <span class="selection">{{ selectionText }}</span>
                <span class="compact-selection">{{ t('reader.selectedShort', selected) }}</span>
              </template>
            </DialogTrigger>
          </div>
          <DialogPortal>
            <DialogOverlay class="dialog-overlay" />
            <DialogContent class="dialog panel jump" :aria-describedby="undefined" @open-auto-focus="showJump"
                           @close-auto-focus="afterJump">
              <form class="panel-body" @submit.prevent="jump" @input="invalid = false">
                <DialogTitle class="font-semibold">{{ t('reader.jump.title') }}</DialogTitle>
                <div class="flex gap-3 mt-4">
                  <label>{{ t('reader.jump.line') }}
                    <input ref="lineInput" v-model="targetLine" required pattern="[0-9]+" inputmode="numeric">
                  </label>
                  <label>{{ t('reader.jump.column') }}
                    <input v-model="targetColumn" placeholder="1" pattern="[0-9]+" inputmode="numeric">
                  </label>
                </div>
                <div class="mt-2 text-sm" aria-live="polite">
                  <span v-if="invalid" class="text-(--error)">{{ t('reader.jump.outOfRange') }}</span>
                  <span v-else class="text-(--muted)">{{ t('reader.jump.lines', { count: content.doc.lines }) }}</span>
                </div>
                <div class="flex gap-3">
                  <DialogClose class="secondary-button" type="button">{{ t('common.cancel') }}</DialogClose>
                  <button class="primary-button" type="submit">{{ t('common.go') }}</button>
                </div>
              </form>
            </DialogContent>
          </DialogPortal>
        </DialogRoot>
        <span class="format">
          {{ language }}
          <span>{{ content.encoding }}</span>
          <span v-if="lineEnding">{{ lineEnding }}</span>
        </span>
        <button class="toolbar-button refresh" :title="refreshTitle" :aria-label="t('reader.refresh')"
                :aria-description="source.refreshError && refreshTitle" :aria-busy="refreshing"
                :aria-disabled="refreshing" @click="emit('refresh')">
          <Check v-if="refreshed" class="text-(--accent)" :size="17" />
          <RefreshCw v-else :class="{ 'animate-spin': refreshing }" :size="17" />
          <TriangleAlert v-if="source.refreshError" class="stale" :size="14" />
        </button>
        <button class="toolbar-button" :aria-pressed="wrap" :title="t('reader.wrap')"
                :aria-label="t('reader.wrap')" @click="wrap = !wrap">
          <WrapText :size="18" />
        </button>
        <DialogRoot>
          <DialogTrigger class="toolbar-button" :title="t('reader.info.title')" :aria-label="t('reader.info.title')">
            <Info :size="18" />
          </DialogTrigger>
          <DialogPortal>
            <DialogOverlay class="dialog-overlay" />
            <DialogContent class="dialog file-info">
              <header>
                <DialogTitle><bdi>{{ name }}</bdi></DialogTitle>
                <DialogClose class="toolbar-button" :aria-label="t('common.close')"><X :size="19" /></DialogClose>
              </header>
              <DialogDescription class="directory"><bdi>{{ directory }}</bdi></DialogDescription>
              <dl>
                <dt>{{ t('files.fields.size') }}</dt><dd>{{ formatSize(file.size) }}</dd>
                <dt>{{ t('files.fields.modified') }}</dt><dd>{{ modifiedDate.format(file.modified) }}</dd>
              </dl>
              <dl>
                <dt>{{ t('reader.info.languageMode') }}</dt><dd>{{ language }}</dd>
                <dt>{{ t('reader.info.encoding') }}</dt><dd>{{ content.encoding }}</dd>
                <dt>{{ t('reader.info.lineEnding') }}</dt><dd>{{ lineEnding || t('reader.info.noLineEnding') }}</dd>
                <dt>{{ t('reader.info.lineCount') }}</dt><dd>{{ content.doc.lines }}</dd>
              </dl>
            </DialogContent>
          </DialogPortal>
        </DialogRoot>
        <button class="toolbar-button" :title="t('files.locate')" :aria-label="t('files.locate')" @click="emit('locate')">
          <LocateFixed :size="18" />
        </button>
        <button class="toolbar-button" aria-haspopup="dialog"
                :title="t('common.moreActions')" :aria-label="t('common.moreActions')"
                @click="actions = { anchor: actionAnchor($event) }">
          <Ellipsis :size="19" />
        </button>
      </footer>

      <FileActions v-if="actions" :location="location" :item="source.item" :size="file.size" can-split
                   :position="{ line, column }" :anchor="actions.anchor" @close="actions = undefined" @split="emit('split')" />
    </Teleport>
  </section>
</template>

<style scoped>
.source-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.tools {
  display: flex;
  align-items: center;
  border-top: 1px solid var(--border);
  padding-inline: 4px;
  font-size: 13px;
  color: var(--muted);
}

.position-space {
  container-type: inline-size;
  display: flex;
  flex: 1;
  min-width: 0;
}

.tools .position {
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

.tools [aria-pressed="true"] {
  color: var(--accent);
}

.refresh {
  position: relative;
}

.stale {
  position: absolute;
  bottom: 4px;
  right: 3px;
  background: var(--surface);
  color: var(--warning);
}

.format {
  display: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  margin: 0 16px;
}

@container (min-width: 610px) {
  .format { display: flex; }
}

.file-info {
  width: min(420px, 100vw - 28px);
  height: fit-content;
  max-height: calc(100dvh - 28px);
  overflow-y: auto;
  padding: 8px 20px 18px;
  overflow-wrap: anywhere;
}

.file-info header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-right: -12px;
  font-weight: 650;
}

.file-info bdi {
  white-space: pre-wrap;
}

.directory {
  font: 13px/1.5 ui-monospace, monospace;
  color: var(--muted);
  max-height: 25dvh;
  overflow-y: auto;
}

.file-info dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 12px 18px;
  padding-top: 16px;
  margin-top: 16px;
  border-top: 1px solid var(--border);
  font-size: 14px;
}

.file-info dt { color: var(--muted); }
.file-info dd { text-align: right; }

.jump {
  width: min(360px, 100vw - 28px);
  height: fit-content;
  max-height: 100dvh;
  overflow-y: auto;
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
</style>
