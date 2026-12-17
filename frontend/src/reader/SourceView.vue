<script setup lang="ts">
import { Ellipsis, Info, LocateFixed, WrapText, X } from '@lucide/vue'
import {
  DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger,
} from 'reka-ui'
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FileActions from '../files/FileActions.vue'
import { absolutePath, displayPath } from '../files/directory'
import { actionAnchor, formatSize, modifiedDate } from '../files/display'
import { useNotices } from '../notices'
import SourceEditor from './SourceEditor.vue'
import { sourceDocument } from './editor'
import { wrap, type Source } from './reader'
import { detectLanguage } from './syntax'

const props = defineProps<{ root: string; source: Source; tools?: HTMLElement | null }>()
const emit = defineEmits<{ locate: []; split: [] }>()
const { t } = useI18n()
const notices = useNotices()
const editor = useTemplateRef('editor')
defineExpose({ snapshot: () => editor.value?.snapshot() })
const lineInput = useTemplateRef('lineInput')
const line = ref(1)
const column = ref(1)
const selected = ref(0)
const positionText = computed(() => t('position', { line: line.value, column: column.value }))
const selectionText = computed(() => selected.value ? t('selectedCharacters', selected.value) : '')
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
const content = sourceDocument(props.source.text)
const syntax = detectLanguage(props.source.path, content.doc.line(1).text)
const language = computed(() => syntax?.name || t('plainText'))
const lineEnding = computed(() => {
  if (content.newline === 'none') return ''
  return content.newline === 'mixed' ? t('mixed') : content.newline
})
onMounted(() => {
  if (content.limitedTabs.size) notices.show('tabs', { message: 'narrowTabs' })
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
  if (!editor.value?.jump(Number(targetLine.value), Number(targetColumn.value || 1))) {
    invalid.value = true
    return
  }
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
    <SourceEditor ref="editor" :source="content" :initial="source.position" :syntax="syntax" :wrap="wrap"
                  @position="position" @save="source.position = $event"
                  @syntax-error="notices.show('syntax', { message: 'syntaxError' })" />
    <Teleport v-if="tools" :to="tools">
      <footer class="tools density-aware">
        <DialogRoot v-model:open="jumping">
          <div class="position-space">
            <DialogTrigger class="toolbar-button position" :title="t('goToLine')" :aria-label="t('goToLine')"
                           :aria-description="selected ? positionText + ' ' + selectionText : positionText">
              <span class="coordinates">{{ positionText }}</span>
              <span class="compact-coordinates">{{ line }}:{{ column }}</span>
              <template v-if="selected">
                <span class="selection">{{ selectionText }}</span>
                <span class="compact-selection">{{ t('selectedShort', selected) }}</span>
              </template>
            </DialogTrigger>
          </div>
          <DialogPortal>
            <DialogOverlay class="dialog-overlay" />
            <DialogContent class="dialog panel jump" :aria-describedby="undefined" @open-auto-focus="showJump"
                           @close-auto-focus="afterJump">
              <form class="panel-body" @submit.prevent="jump" @input="invalid = false">
                <DialogTitle class="font-semibold">{{ t('goToLine') }}</DialogTitle>
                <div class="flex gap-3 mt-4">
                  <label>{{ t('line') }}
                    <input ref="lineInput" v-model="targetLine" required pattern="[0-9]+" inputmode="numeric">
                  </label>
                  <label>{{ t('column') }}
                    <input v-model="targetColumn" placeholder="1" pattern="[0-9]+" inputmode="numeric">
                  </label>
                </div>
                <div class="mt-2 text-sm" aria-live="polite">
                  <span v-if="invalid" class="text-(--error)">{{ t('outOfRange') }}</span>
                  <span v-else class="text-(--muted)">{{ t('lines', { count: content.doc.lines }) }}</span>
                </div>
                <div class="flex gap-3">
                  <DialogClose class="secondary-button" type="button">{{ t('cancel') }}</DialogClose>
                  <button class="primary-button" type="submit">{{ t('go') }}</button>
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
        <button class="toolbar-button" :aria-pressed="wrap" :title="t('wrap')" :aria-label="t('wrap')" @click="wrap = !wrap">
          <WrapText :size="18" />
        </button>
        <DialogRoot>
          <DialogTrigger class="toolbar-button" :title="t('fileInfo')" :aria-label="t('fileInfo')">
            <Info :size="18" />
          </DialogTrigger>
          <DialogPortal>
            <DialogOverlay class="dialog-overlay" />
            <DialogContent class="dialog file-info">
              <header>
                <DialogTitle><bdi>{{ name }}</bdi></DialogTitle>
                <DialogClose class="toolbar-button" :aria-label="t('close')"><X :size="19" /></DialogClose>
              </header>
              <DialogDescription class="directory"><bdi>{{ directory }}</bdi></DialogDescription>
              <dl>
                <dt>{{ t('size') }}</dt><dd>{{ formatSize(source.size) }}</dd>
                <dt>{{ t('modified') }}</dt><dd>{{ modifiedDate.format(source.modified) }}</dd>
              </dl>
              <dl>
                <dt>{{ t('languageMode') }}</dt><dd>{{ language }}</dd>
                <dt>{{ t('encoding') }}</dt><dd>{{ content.encoding }}</dd>
                <dt>{{ t('lineEnding') }}</dt><dd>{{ lineEnding || t('noLineEnding') }}</dd>
                <dt>{{ t('lineCount') }}</dt><dd>{{ content.doc.lines }}</dd>
              </dl>
            </DialogContent>
          </DialogPortal>
        </DialogRoot>
        <button class="toolbar-button" :title="t('locateFile')" :aria-label="t('locateFile')" @click="emit('locate')">
          <LocateFixed :size="18" />
        </button>
        <button class="toolbar-button" :title="t('moreActions')" :aria-label="t('moreActions')" aria-haspopup="dialog"
                @click="actions = { anchor: actionAnchor($event) }">
          <Ellipsis :size="19" />
        </button>
      </footer>

      <FileActions v-if="actions" :location="location" :item="source.item" :size="source.size" can-split
                   :anchor="actions.anchor" @close="actions = undefined" @split="emit('split')" />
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
