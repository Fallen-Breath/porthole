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
  indentation, jumpTo, numberGutter, readingPosition, readOnly, revisit, snapshotScroll, viewPosition,
  type InitialPosition, type sourceDocument, type ViewPosition,
} from './editor'
import type { ReadingTarget } from './reader'
import { highlighting } from './syntax'
import './editor.css'

const props = defineProps<{
  source: ReturnType<typeof sourceDocument>
  initial?: InitialPosition
  viewport?: ViewPosition
  target?: ReadingTarget
  syntax: LanguageDescription | null
  wrap: boolean
}>()
const emit = defineEmits<{
  position: [line: number, column: number, selected: number]
  syntaxError: []
}>()
const { t, locale } = useI18n()
const host = useTemplateRef('host')
const { source, syntax, initial } = props
const wrapping = new Compartment()
const language = new Compartment()
const labels = new Compartment()
let view: EditorView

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
  return readingPosition(view, source)
}

defineExpose({ jump, focus, snapshot, position: () => viewPosition(view, source) })

function navigate(target?: ReadingTarget) {
  if (!target) return
  const position = target.position
  if (position) {
    if ('top' in position) revisit(view, position)
    else if (!jump(position.line, position.column)) return target.arrived()
  }
  target.arrived(viewPosition(view, source))
}

onMounted(async () => {
  const { doc, cursorPosition } = source
  const parent = host.value!
  const wrapWidth = props.wrap ? parent.clientWidth : 0
  let scrollTo
  if (initial && 'scroll' in initial) {
    scrollTo = snapshotScroll(initial, wrapWidth)
  } else if (initial) {
    scrollTo = EditorView.scrollIntoView(initial.center, { y: 'center' })
  }
  view = new EditorView({
    doc,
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
      highlightSelectionMatches(),
      bracketMatching(),
      indentation(source),
      highlighting,
      language.of(syntax?.support?.language ?? []),
      EditorView.clipboardOutputFilter.of((_, state) => source.copyText(state)),
      EditorView.updateListener.of(update => {
        if (update.selectionSet) emit('position', ...cursorPosition(update.state))
      }),
    ],
  })
  if (props.viewport && !props.target?.position) revisit(view, props.viewport)
  if (initial && !('scroll' in initial) && !props.wrap && initial.scrollLeft) {
    // Apply the pending vertical jump before restoring the horizontal offset.
    view.coordsAtPos(initial.center)
    view.scrollDOM.scrollLeft = initial.scrollLeft
  }
  emit('position', ...cursorPosition(view.state))
  watch(() => props.target, navigate, { immediate: true })
  if (!syntax || syntax.support) return
  try {
    const support = await syntax.load()
    if (host.value) view.dispatch({ effects: language.reconfigure(support.language) })
  } catch {
    if (host.value) emit('syntaxError')
  }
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
  <div ref="host" class="source-editor code-editor" />
</template>

<style scoped>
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
