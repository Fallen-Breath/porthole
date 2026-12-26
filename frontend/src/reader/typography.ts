import { Compartment, EditorState } from '@codemirror/state'
import { drawSelection, EditorView } from '@codemirror/view'
import { computed, ref, watch } from 'vue'

import { editorSnapshot } from './editor'
import { bundledFonts, selectedFont } from './fonts'
import { fontSize, lineHeight, showIndentGuides, showLineNumbers, tabWidth, wrapIndent } from './reader'
import './editor.css'

const fontFamily = ref('')
export const editorFont = computed(() =>
  `${fontSize.value}px/${lineHeight.value} ${fontFamily.value || 'ui-monospace'}`)
export const editorClasses = computed(() => ({
  'hide-line-numbers': !showLineNumbers.value,
  'indent-guides': showIndentGuides.value,
}))

watch(selectedFont, async name => {
  let family = name === 'system' ? '' : `"${name}"`
  if (bundledFonts.some(font => name === font)) {
    // Keep the old layout until the new font can be applied in a single update.
    family = `"Porthole ${name}"`
    const faces = await document.fonts.load(`${fontSize.value}px ${family}`).catch(() => [])
    if (name !== selectedFont.value) return
    if (!faces.length) family = ''
  }
  fontFamily.value = family
}, { immediate: true })

export function useTypography(current: () => EditorView | undefined, preservePosition = true) {
  const slot = new Compartment()
  function layout() {
    // Text can move without changing line height. Redraw the selection without
    // resetting it, which would unfold any code containing the cursor.
    return [
      drawSelection(),
      EditorState.tabSize.of(tabWidth.value),
      EditorView.editorAttributes.of({
        style: `--code-font:${editorFont.value};--tab-width:${tabWidth.value}ch`,
        'data-wrap-indent': wrapIndent.value,
      }),
    ]
  }
  watch([editorFont, tabWidth, wrapIndent], ([font], [previousFont]) => {
    const view = current()
    if (!view) return
    const effect = slot.reconfigure(layout())
    // Scrolling the sample into view would also scroll the surrounding settings.
    if (font === previousFont || !preservePosition || !view.scrollDOM.scrollTop) return view.dispatch({ effects: effect })
    const { firstVisible, scroll } = editorSnapshot(view)
    const anchor = view.lineWrapping
      ? EditorView.scrollIntoView(firstVisible, { y: 'start', yMargin: 0 })
      : scroll
    view.dispatch({ effects: [effect, anchor] })
  })
  return () => slot.of(layout())
}
