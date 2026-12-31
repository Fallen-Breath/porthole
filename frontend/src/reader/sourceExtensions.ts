import { standardKeymap } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, type LanguageDescription } from '@codemirror/language'
import { highlightSelectionMatches } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap } from '@codemirror/view'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useNotices } from '../notices'
import { readOnly, type sourceDocument } from './editor'
import { useSyntax } from './syntax'
import { useCodeTheme } from './theme'
import { useTypography } from './typography'
import { useWhitespace } from './whitespace'

// A refresh can replace the editor, including when a whole file grows
// past the automatic read limit. Let an active drag finish first.
export function useReaderPress() {
  const holding = ref(false)
  function release() {
    holding.value = false
  }
  onMounted(() => {
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    window.addEventListener('blur', release)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('pointerup', release, true)
    window.removeEventListener('pointercancel', release, true)
    window.removeEventListener('blur', release)
  })
  return holding
}

// On a very wide line CodeMirror can hit an offscreen spacer instead
// of the text under the pointer. Check only when the drag ends.
function missedDrag(event: MouseEvent, view: EditorView) {
  const { head, empty } = view.state.selection.main
  if (empty || view.lineWrapping || event.button !== 0 || event.detail !== 1 ||
      event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false
  if (!(event.target instanceof Element) || !event.target.closest('.cm-line')) return false
  const scroller = view.scrollDOM
  if (scroller.scrollWidth <= scroller.clientWidth) return false

  const { clientX: x, clientY: y } = event
  const caret = view.contentDOM.ownerDocument.caretPositionFromPoint?.(x, y)
  if (caret?.offsetNode.nodeType === Node.TEXT_NODE && view.contentDOM.contains(caret.offsetNode)) {
    const pos = view.posAtDOM(caret.offsetNode, caret.offset)
    // The browser also returns a nearby caret in empty space.
    for (const index of [pos - 1, pos]) {
      if (index < 0 || index >= view.state.doc.length) continue
      const rect = view.coordsForChar(index)
      if (rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return Math.abs(pos - head) > 1
      }
    }
  }

  // A gap may cover the entire visible row. Allow ordinary trailing
  // whitespace, where the selection legitimately ends at the line end.
  if (head === view.state.doc.lineAt(head).to) return false
  const end = view.coordsAtPos(head)
  const box = scroller.getBoundingClientRect()
  return !end || end.right < box.left || end.left > box.right
}

export function useSourceExtensions(
  current: () => EditorView | undefined, source: () => ReturnType<typeof sourceDocument>,
  syntax: () => LanguageDescription | null, failed: () => void, preview = false,
) {
  const { t, locale } = useI18n()
  const notices = useNotices()
  const labels = new Compartment()
  const language = useSyntax(current, syntax, failed)
  const theme = useCodeTheme(current)
  const typography = useTypography(current, !preview)
  const whitespace = useWhitespace(current)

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

  watch(locale, () => {
    const view = current()
    if (!view) return
    // Changing EditorState.phrases redraws the whole view before handling scroll effects.
    const scroll = view.scrollSnapshot()
    view.dispatch({ effects: labels.reconfigure(translations()) })
    view.dispatch({ effects: scroll })
  })

  return (numbers: Extension) => [
    readOnly(() => current()!),
    EditorView.domEventObservers({
      mouseup(event, view) {
        if (missedDrag(event, view)) notices.show('selection', { message: 'reader.selectionMismatch' })
      },
    }),
    labels.of(translations()),
    numbers,
    foldGutter({
      domEventHandlers: { click: (_view, _line, event) => event.target === event.currentTarget },
    }),
    keymap.of([...standardKeymap, ...foldKeymap]),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    whitespace(),
    highlightSelectionMatches(),
    bracketMatching(),
    typography(),
    theme(),
    language(),
    EditorView.clipboardOutputFilter.of((_, state) => source().copyText(state)),
  ]
}
