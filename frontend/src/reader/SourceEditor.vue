<script setup lang="ts">
import { foldState, type LanguageDescription } from '@codemirror/language'
import { Compartment } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'

import {
  alignBottom, atBottom, focusSource, jumpTo, jumpToMatch, numberGutter, readingPosition, restoreHorizontal, revisit,
  snapshotScroll, updateDocument, viewPosition, type InitialPosition, type sourceDocument, type ViewPosition,
} from './editor'
import { matchPosition, type ReadingTarget } from './reader'
import { useSourceExtensions } from './sourceExtensions'
import { editorClasses, editorFont } from './typography'

const props = defineProps<{
  source: ReturnType<typeof sourceDocument>
  initial?: InitialPosition
  endScrollLeft?: number
  viewport?: ViewPosition
  diskSize?: number
  target?: ReadingTarget
  syntax: LanguageDescription | null
  wrap: boolean
  preview?: boolean
}>()
const emit = defineEmits<{
  position: [line: number, column: number, selected: number]
  syntaxError: []
}>()
const host = useTemplateRef('host')
let view: EditorView
const extensions = useSourceExtensions(
  () => view, () => props.source, () => props.syntax, () => emit('syntaxError'), props.preview,
)
const wrapping = new Compartment()
watch(() => props.wrap, enabled => {
  view?.dispatch({ effects: wrapping.reconfigure(enabled ? EditorView.lineWrapping : []) })
})

function jump(line: number, column: number) {
  return jumpTo(view, line, column)
}

function snapshot() {
  return readingPosition(view, props.source)
}

defineExpose({
  jump, focus: () => focusSource(view), snapshot, position: () => viewPosition(view, props.source),
  atEnd: () => atBottom(view),
})

function restore(position: ViewPosition) {
  if ('top' in position) return revisit(view, position)
  const { doc } = view.state
  const offset = Math.round(Math.min(1, position.offset / (props.diskSize || 1)) * doc.length)
  const line = doc.lineAt(offset).number
  revisit(view, { line, column: 1, ...position.cursor, top: line, left: position.left })
}

function navigate(target?: ReadingTarget) {
  if (!target) return
  const position = target.position
  if (position) {
    if ('left' in position) restore(position)
    else if ('column' in position) {
      if (!jump(position.line, position.column)) return target.arrived()
    } else {
      const { line, column, length } = matchPosition(position, props.source.encoding)
      jumpToMatch(view, line, column, length)
    }
  }
  target.arrived(viewPosition(view, props.source))
}

function refresh(source: typeof props.source, previous: typeof props.source) {
  // An automatic guess can change just because a comment was added.
  // Keep normal edit mapping unless the decoding choice changed too.
  if (source.manualEncoding !== previous.manualEncoding && source.text !== previous.text) {
    const position = viewPosition(view, previous)
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: source.doc }, selection: { anchor: 0 } })
    revisit(view, position)
    return
  }
  const diskText = props.diskSize === undefined ? undefined : { before: previous.text, after: source.text }
  if (!updateDocument(view, source.doc, [], diskText)) {
    // A change to line endings can affect the selection count without changing the editor document.
    emit('position', ...source.cursorPosition(view.state))
  }
}

onMounted(() => {
  const { initial } = props
  const parent = host.value!
  const wrapWidth = props.wrap ? parent.clientWidth : 0
  let scrollTo
  if (props.endScrollLeft !== undefined) {
    scrollTo = EditorView.scrollIntoView(props.source.doc.length, { y: 'end' })
  } else if (initial?.scroll) {
    scrollTo = snapshotScroll(initial, wrapWidth, editorFont.value)
  } else if (initial) {
    scrollTo = EditorView.scrollIntoView(initial.center, { y: 'center' })
  }
  view = new EditorView({
    doc: props.source.doc,
    parent,
    selection: initial?.selection,
    scrollTo,
    extensions: [
      extensions(numberGutter()),
      wrapping.of(props.wrap ? EditorView.lineWrapping : []),
      initial ? foldState.init(() => initial.folds) : [],
      EditorView.updateListener.of(update => {
        if (update.docChanged || update.selectionSet) emit('position', ...props.source.cursorPosition(update.state))
      }),
    ],
  })
  if (props.endScrollLeft !== undefined) alignBottom(view, props.endScrollLeft)
  else if (props.viewport && !props.target?.position) restore(props.viewport)
  else if (initial && !initial.scroll) restoreHorizontal(view, initial.center, initial.scrollLeft)
  emit('position', ...props.source.cursorPosition(view.state))
  watch(() => props.source, refresh)
  watch(() => props.target, navigate, { immediate: true })
})

onBeforeUnmount(() => view.destroy())
</script>

<template>
  <div ref="host" class="source-editor code-editor" :class="editorClasses" />
</template>
