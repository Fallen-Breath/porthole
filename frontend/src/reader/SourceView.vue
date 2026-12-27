<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useNotices } from '../notices'
import { associations, temporaryLanguages } from '../preferences/associations'
import SourceEditor from './SourceEditor.vue'
import { restorePosition, sourceDocument, type ViewPosition } from './editor'
import { wrap, type ReadingTarget, type Source } from './reader'
import { languageMode } from './syntax'

const props = defineProps<{
  tabId: symbol
  fullPath: string
  source: Source
  file: { text: string }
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
const mode = computed(() => languageMode(
  props.fullPath, content.value.doc.line(1).text, associations.value, temporaryLanguages.value,
))
const lineEnding = computed(() => {
  const { newline } = content.value
  if (newline === 'none') return ''
  return newline === 'mixed' ? t('reader.info.mixed') : newline
})
const saved = props.source.position
const viewport = saved && 'top' in saved ? saved : undefined
const initial = saved && !('top' in saved) ? restorePosition(saved, content.value) : undefined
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
  encoding: computed(() => content.value.encoding),
  lineCount: computed(() => content.value.doc.lines),
  jump,
  focus: () => editor.value?.focus(),
  snapshot: () => editor.value?.snapshot(),
  position: () => editor.value?.position(),
})
</script>

<template>
  <SourceEditor ref="editor" :source="content" :initial="initial" :viewport="viewport" :syntax="mode.syntax" :wrap="wrap"
                :target="target"
                @position="position"
                @syntax-error="notices.show('syntax', { message: 'reader.error.syntax' })" />
</template>
