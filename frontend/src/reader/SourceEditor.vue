<script setup lang="ts">
import { standardKeymap } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, foldState, type LanguageDescription } from '@codemirror/language'
import { highlightSelectionMatches } from '@codemirror/search'
import { Compartment, EditorState } from '@codemirror/state'
import {
  EditorView, highlightActiveLine, highlightActiveLineGutter, keymap,
} from '@codemirror/view'
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  jumpTo, jumpToMatch, numberGutter, readingPosition, readOnly, restoreHorizontal, revisit,
  snapshotScroll, updateDocument, viewPosition, type InitialPosition, type sourceDocument, type ViewPosition,
} from './editor'
import type { ReadingTarget } from './reader'
import { useSyntax } from './syntax'
import { useCodeTheme } from './theme'
import { editorClasses, editorFont, useTypography } from './typography'
import { useWhitespace } from './whitespace'

const props = defineProps<{
  source: ReturnType<typeof sourceDocument>
  initial?: InitialPosition
  viewport?: ViewPosition
  target?: ReadingTarget
  syntax: LanguageDescription | null
  wrap: boolean
  preview?: boolean
}>()
const emit = defineEmits<{
  position: [line: number, column: number, selected: number]
  syntaxError: []
}>()
const { t, locale } = useI18n()
const host = useTemplateRef('host')
const wrapping = new Compartment()
const labels = new Compartment()
let view: EditorView
const language = useSyntax(() => view, () => props.syntax, () => emit('syntaxError'))
const theme = useCodeTheme(() => view)
const typography = useTypography(() => view, !props.preview)
const whitespace = useWhitespace(() => view)

function translations() {
  return [
    EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': t('reader.source') }),
    EditorState.phrases.of({
      'Fold line': t('reader.editor.foldLine'),
      'Unfold line': t('reader.editor.unfoldLine'),
      'folded code': t('reader.editor.foldedCode'),
      unfold: t('reader.editor.unfoldLine'),
      'Folded lines': t('reader.editor.foldedLines'),
      'Unfolded lines': t('reader.editor.unfoldedLines'),
      to: t('reader.editor.to'),
    }),
  ]
}

function jump(line: number, column: number) {
  return jumpTo(view, line, column)
}

function focus() {
  // Before the jump's scroll event fires, CodeMirror can mistake reaching
  // the top for a focus-induced scroll and restore both previous offsets.
  const { scrollLeft, scrollTop } = view.scrollDOM
  view.focus()
  view.scrollDOM.scrollTo(scrollLeft, scrollTop)
}

function snapshot() {
  return readingPosition(view, props.source)
}

defineExpose({ jump, focus, snapshot, position: () => viewPosition(view, props.source) })

function navigate(target?: ReadingTarget) {
  if (!target) return
  const position = target.position
  if (position) {
    if ('top' in position) revisit(view, position)
    else if ('column' in position) {
      if (!jump(position.line, position.column)) return target.arrived()
    } else {
      const match = position.firstMatch
      const { encoding } = props.source
      const nonAscii = (encoding === 'gbk' || encoding === 'gb18030') && match?.firstNonAscii
      const column = !match || nonAscii === 'before' ? 1 : match.column
      jumpToMatch(view, position.line, column, !match || nonAscii ? 0 : match.length)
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
  if (!updateDocument(view, source.doc)) {
    // A change to line endings can affect the selection count without changing the editor document.
    emit('position', ...source.cursorPosition(view.state))
  }
}

onMounted(() => {
  const { initial } = props
  const parent = host.value!
  const wrapWidth = props.wrap ? parent.clientWidth : 0
  let scrollTo
  if (initial && 'scroll' in initial) {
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
      readOnly(() => view),
      labels.of(translations()),
      wrapping.of(props.wrap ? EditorView.lineWrapping : []),
      numberGutter,
      foldGutter({
        domEventHandlers: { click: (_view, _line, event) => event.target === event.currentTarget },
      }),
      initial ? foldState.init(() => initial.folds) : [],
      keymap.of([...standardKeymap, ...foldKeymap]),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      whitespace(),
      highlightSelectionMatches(),
      bracketMatching(),
      typography(),
      theme(),
      language(),
      EditorView.clipboardOutputFilter.of((_, state) => props.source.copyText(state)),
      EditorView.updateListener.of(update => {
        if (update.docChanged || update.selectionSet) emit('position', ...props.source.cursorPosition(update.state))
      }),
    ],
  })
  if (props.viewport && !props.target?.position) revisit(view, props.viewport)
  if (initial && !('scroll' in initial)) restoreHorizontal(view, initial.center, initial.scrollLeft)
  emit('position', ...props.source.cursorPosition(view.state))
  watch(() => props.source, refresh)
  watch(() => props.target, navigate, { immediate: true })
})

watch(() => props.wrap, wrap => {
  view.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) })
})
watch(locale, () => {
  // Changing EditorState.phrases redraws the whole view before handling scroll effects.
  const scroll = view.scrollSnapshot()
  view.dispatch({ effects: labels.reconfigure(translations()) })
  view.dispatch({ effects: scroll })
})
onBeforeUnmount(() => view.destroy())
</script>

<template>
  <div ref="host" class="source-editor code-editor" :class="editorClasses" />
</template>

<style scoped>
.source-editor.hide-line-numbers :deep(.cm-lineNumbers) {
  /* CodeMirror's base theme sets display: flex !important on each gutter. */
  display: none !important;
}

.source-editor :deep(.cm-lineNumbers .cm-gutterElement) {
  min-width: 34px;
  padding: 0 3px 0 8px;
  cursor: pointer;
}

.source-editor :deep(.cm-foldGutter span) {
  display: block;
  width: 23px;
  text-align: center;
}

.source-editor :deep(.cm-foldPlaceholder) {
  border-color: var(--border);
  background: var(--soft);
  color: var(--accent);
  padding-inline: 4px;
}

.source-editor :deep(.cm-activeLineGutter) {
  color: var(--accent);
}

.source-editor :deep(.cm-activeLineGutter),
.source-editor :deep(.cm-activeLine) {
  /* CodeMirror paints the selection behind the line. */
  background-color: color-mix(in srgb, var(--accent) 7%, transparent);
}

.source-editor :deep(.cm-selectionMatch),
.source-editor :deep(.cm-matchingBracket) {
  background: var(--selected);
  outline: 1px solid var(--input-border);
}
</style>
