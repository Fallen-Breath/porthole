<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TextEncoding } from '../api/file'
import { useNotices } from '../notices'
import { associations, temporaryLanguages } from '../preferences/associations'
import SourceEditor from './SourceEditor.vue'
import { restorePosition, sourceDocument, type ViewPosition } from './editor'
import { encodingLabel, wrap, type ReadingTarget, type Source } from './reader'
import { useReaderPress } from './sourceExtensions'
import { languageMode } from './syntax'

const props = defineProps<{
  tabId: symbol
  fullPath: string
  source: Source
  file: { text: string; size: number; encoding?: TextEncoding; bom?: boolean; manual?: boolean }
  target?: ReadingTarget
}>()
const emit = defineEmits<{ jump: [before: ViewPosition, after: ViewPosition] }>()
const { t } = useI18n()
const notices = useNotices()
const editor = useTemplateRef('editor')
const holding = useReaderPress()
const cursor = reactive({ line: 1, column: 1 })
const selected = ref(0)
const text = computed(() => props.file.text)
const encoding = computed(() => props.file.encoding)
const manual = computed(() => props.file.manual)
const content = computed(() => sourceDocument(text.value, encoding.value, manual.value))
const mode = computed(() => languageMode(
  props.fullPath, content.value.doc.line(1).text, associations.value, temporaryLanguages.value,
))
const lineEnding = computed(() => {
  const { newline } = content.value
  if (newline === 'none') return ''
  return newline === 'mixed' ? t('reader.info.mixed') : newline
})
const saved = props.source.position
const snapshot = saved && 'viewport' in saved ? saved : undefined
const redecoded = snapshot && snapshot.manualEncoding !== content.value.manualEncoding && snapshot.text !== text.value
const near = snapshot && 'offset' in snapshot.viewport
  ? Math.round(Math.min(1, snapshot.viewport.offset / (props.file.size || 1)) * content.value.doc.length) : undefined
const initial = redecoded ? undefined : restorePosition(snapshot, content.value, near, !props.source.version)
const viewport = saved && 'left' in saved ? saved : !initial ? snapshot?.viewport : undefined
const endScrollLeft = snapshot?.atEnd && !props.source.version && !redecoded && !props.target?.position
  ? snapshot.scrollLeft : undefined
props.source.position = undefined

watch(content, document => {
  if (document.limitedTabs) notices.show('tabs', { message: 'reader.narrowTabs' })
}, { immediate: true })
onBeforeUnmount(() => {
  props.source.position = editor.value?.snapshot()
})

function position(line: number, column: number, count: number) {
  cursor.line = line
  cursor.column = column
  selected.value = count
}

function jump(line: number, column: number) {
  const before = editor.value!.position()
  if (!editor.value!.jump(line, column)) return false
  emit('jump', before, editor.value!.position())
  return true
}

defineExpose({
  tabId: props.tabId,
  path: props.source.path,
  cursor, selected, mode, lineEnding,
  encoding: computed(() => encodingLabel({ encoding: content.value.encoding, bom: props.file.bom ?? text.value.startsWith('\uFEFF') })),
  lineCount: computed(() => content.value.doc.lines),
  jump,
  interacting: holding,
  atEnd: () => !!editor.value?.atEnd(),
  focus: () => editor.value?.focus(),
  snapshot: () => editor.value?.snapshot(),
  position: () => editor.value?.position(),
})
</script>

<template>
  <SourceEditor ref="editor" :source="content" :disk-size="source.version ? undefined : file.size"
                :initial="initial" :viewport="viewport" :syntax="mode.syntax" :wrap="wrap" :target="target"
                :end-scroll-left="endScrollLeft"
                @pointerdown.left="holding = true"
                @position="position"
                @syntax-error="notices.show('syntax', { message: 'reader.error.syntax' })" />
</template>
