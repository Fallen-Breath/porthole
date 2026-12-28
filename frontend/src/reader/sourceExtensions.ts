import { standardKeymap } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, type LanguageDescription } from '@codemirror/language'
import { highlightSelectionMatches } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap } from '@codemirror/view'
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { readOnly, type sourceDocument } from './editor'
import { useSyntax } from './syntax'
import { useCodeTheme } from './theme'
import { useTypography } from './typography'
import { useWhitespace } from './whitespace'

export function useSourceExtensions(
  current: () => EditorView | undefined, source: () => ReturnType<typeof sourceDocument>,
  syntax: () => LanguageDescription | null, wrap: () => boolean, failed: () => void, preview = false,
) {
  const { t, locale } = useI18n()
  const labels = new Compartment()
  const wrapping = new Compartment()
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

  watch(wrap, enabled => {
    current()?.dispatch({ effects: wrapping.reconfigure(enabled ? EditorView.lineWrapping : []) })
  })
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
    labels.of(translations()),
    wrapping.of(wrap() ? EditorView.lineWrapping : []),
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
