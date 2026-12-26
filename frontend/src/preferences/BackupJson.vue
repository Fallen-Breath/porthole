<script setup lang="ts">
import { history, historyKeymap, standardKeymap } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'

import { detectLanguage, useSyntax } from '../reader/syntax'
import { useCodeTheme } from '../reader/theme'

const props = defineProps<{ readonly: boolean; label: string; hint: string }>()
const value = defineModel<string>({ required: true })
const host = useTemplateRef('host')
const json = detectLanguage('settings.json', '')
let view: EditorView | undefined
const language = useSyntax(() => view, () => json, () => {})
const theme = useCodeTheme(() => view)

onMounted(() => {
  view = new EditorView({
    parent: host.value!,
    doc: value.value,
    extensions: [
      language(), theme(), EditorView.lineWrapping, placeholder(props.hint),
      EditorView.contentAttributes.of({
        'aria-label': props.label, tabindex: '0', 'aria-readonly': String(props.readonly),
        spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off',
      }),
      props.readonly
        ? [EditorState.readOnly.of(true), EditorView.editable.of(false), keymap.of(standardKeymap)]
        : [
            history(), keymap.of([...standardKeymap, ...historyKeymap]),
            EditorView.updateListener.of(update => {
              if (update.docChanged) value.value = update.state.doc.toString()
            }),
          ],
    ],
  })
})

watch(value, next => {
  if (view && view.state.doc.toString() !== next) {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
  }
})
onBeforeUnmount(() => view?.destroy())

function select() {
  view?.focus()
  view?.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
}
defineExpose({ select })
</script>

<template>
  <div ref="host" class="backup-json" :class="{ readonly }" />
</template>

<style scoped>
.backup-json {
  overflow: hidden;
  border: 1px solid var(--input-border);
  border-radius: 9px;
  background: var(--surface);
  min-height: 56px;
  height: min(43dvh, 328px);
  font-size: 14px;
}
.readonly { border-color: var(--border); }
.backup-json:not(.readonly):focus-within { outline: 1px solid var(--accent); border-color: var(--accent); }
.backup-json :deep(.cm-editor) {
  height: 100%;
  color: var(--ink);
  background: var(--surface);
  outline: none;
}
.readonly :deep(.cm-editor) { background: color-mix(in srgb, var(--page) 64%, var(--surface)); }
.backup-json :deep(.cm-scroller) {
  overscroll-behavior: none;
  font-family: ui-monospace, 'Cascadia Mono', Consolas, 'Liberation Mono', monospace;
  font-variant-ligatures: none;
  line-height: 1.65;
  color: inherit;
  background: inherit;
}
.backup-json :deep(.cm-content) {
  padding-block: 10px;
  cursor: text;
  user-select: text;
  -webkit-user-select: text;
}
.backup-json :deep(.cm-line) { padding-inline: 12px; }
.backup-json :deep(.cm-placeholder) { color: var(--subtle); }
@media (pointer:coarse) { .backup-json { font-size: 16px; } }
</style>
