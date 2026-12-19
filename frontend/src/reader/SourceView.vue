<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { FileContent } from '../api/file'
import { useNotices } from '../notices'
import SourceEditor from './SourceEditor.vue'
import { restorePosition, sourceDocument, type InitialPosition, type ViewPosition } from './editor'
import { wrap, type ReadingTarget, type Source } from './reader'
import { detectLanguage } from './syntax'

const props = defineProps<{
  source: Source
  file: FileContent
  target?: ReadingTarget
}>()
const emit = defineEmits<{ jump: [before: ViewPosition, after: ViewPosition] }>()
const { t } = useI18n()
const notices = useNotices()
const editor = useTemplateRef('editor')
const cursor = reactive({ line: 1, column: 1 })
const selected = ref(0)
const text = computed(() => props.file.text)
const content = computed(() => sourceDocument(text.value))
const syntax = computed(() => detectLanguage(props.source.path, content.value.doc.line(1).text))
const language = computed(() => syntax.value?.name || t('reader.info.plainText'))
const lineEnding = computed(() => {
  const { newline } = content.value
  if (newline === 'none') return ''
  return newline === 'mixed' ? t('reader.info.mixed') : newline
})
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
  path: props.source.path,
  cursor, selected, language, lineEnding,
  encoding: computed(() => content.value.encoding),
  lineCount: computed(() => content.value.doc.lines),
  jump,
  focus: () => editor.value?.focus(),
  snapshot: () => editor.value?.snapshot(),
  position: () => editor.value?.position(),
})
</script>

<template>
  <SourceEditor ref="editor" :key="text" :source="content" :initial="initial" :viewport="viewport" :syntax="syntax" :wrap="wrap"
                :target="target"
                @position="position"
                @syntax-error="notices.show('syntax', { message: 'reader.error.syntax' })" />
</template>
