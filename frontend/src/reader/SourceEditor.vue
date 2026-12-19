<script setup lang="ts">
import { standardKeymap } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, foldState, type LanguageDescription } from '@codemirror/language'
import { highlightSelectionMatches } from '@codemirror/search'
import { Compartment, EditorState, Transaction } from '@codemirror/state'
import {
  drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap,
} from '@codemirror/view'
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  indentation, jumpTo, numberGutter, readingPosition, revisit, tabSize, viewPosition,
  type InitialPosition, type sourceDocument, type ViewPosition,
} from './editor'
import type { ReadingTarget } from './reader'
import { highlighting } from './syntax'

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
    scrollTo = initial.wrapWidth !== wrapWidth
      ? EditorView.scrollIntoView(initial.firstVisible, { y: 'start', x: 'start', yMargin: 0 })
      : initial.scroll
  } else if (initial) {
    scrollTo = EditorView.scrollIntoView(initial.center, { y: 'center' })
  }
  view = new EditorView({
    doc,
    parent,
    selection: initial?.selection,
    scrollTo,
    extensions: [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      // While unfocused, CodeMirror can read a displaced DOM selection after
      // highlighting or infer a backward select-all. Keep select.pointer intact.
      EditorState.transactionFilter.of(tr => {
        if (!view.hasFocus && tr.selection && !tr.docChanged && !tr.effects.length &&
            tr.annotation(Transaction.userEvent) === 'select') {
          return []
        }
        return tr
      }),
      EditorView.domEventObservers({
        // Focus before a long press so redrawing matching words preserves the native selection.
        touchstart: () => view.focus(),
        pointerdown(event, view) {
          if (event.pointerType !== 'mouse' || event.button !== 0) return
          if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
          const range = view.state.selection.main
          if (range.empty) return

          // Collapse before CodeMirror's mousedown so even a one-character drag starts a new selection.
          const anchor = view.posAtCoords(event)
          if (anchor !== null && anchor >= range.from && anchor <= range.to) {
            view.dispatch({ selection: { anchor } })
          }
        },
      }),
      EditorState.tabSize.of(tabSize),
      labels.of(translations()),
      wrapping.of(props.wrap ? EditorView.lineWrapping : []),
      numberGutter,
      foldGutter({
        domEventHandlers: { click: (_view, _line, event) => event.target === event.currentTarget },
      }),
      initial ? foldState.init(() => initial.folds) : [],
      keymap.of([...standardKeymap, ...foldKeymap]),
      drawSelection(),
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
  <div ref="host" class="source-editor" />
</template>

<style scoped>
.source-editor {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--surface);
}

.source-editor :deep(.cm-editor) {
  height: 100%;
  outline: none;
}

.source-editor :deep(.cm-scroller) {
  font: 14px/1.6 ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-variant-ligatures: none;
  overscroll-behavior: contain;
}

.source-editor :deep(.cm-content) {
  padding-block: 10px;
  cursor: text;
  user-select: text;
  -webkit-user-select: text;
}

.source-editor :deep(.cm-line) {
  padding-inline: 8px;
}

.source-editor :deep(.cm-indented) {
  background: repeating-linear-gradient(to right, var(--border) 0 1px, transparent 1px 4ch)
    8px 0 / var(--indent) 100% no-repeat;
}

.source-editor :deep(.cm-lineWrapping .cm-indented) {
  --continuation: min(var(--indent), 30%);
  padding-left: calc(8px + var(--continuation));
  text-indent: calc(-1 * var(--continuation));
}

.source-editor :deep(.cm-gutters.cm-gutters-before) {
  background: var(--surface);
  color: var(--subtle);
  border: none;
  user-select: none;
  -webkit-user-select: none;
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

.source-editor :deep(.cm-cursor) {
  border-left: 2px solid var(--accent);
}

.source-editor :deep(.cm-selectionBackground) {
  background: color-mix(in srgb, var(--accent) 24%, transparent) !important;
}

.source-editor :deep(.cm-selectionMatch),
.source-editor :deep(.cm-matchingBracket) {
  background: var(--selected);
  outline: 1px solid var(--input-border);
}
</style>
