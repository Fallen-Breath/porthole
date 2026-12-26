import { HighlightStyle, syntaxHighlighting, type TagStyle } from '@codemirror/language'
import { Compartment } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import {
  defaultSettingsGithubDark, defaultSettingsGithubLight, githubDarkStyle, githubLightStyle,
} from '@uiw/codemirror-theme-github'
import {
  defaultSettingsVscodeDark, defaultSettingsVscodeLight, vscodeDarkStyle, vscodeLightStyle,
} from '@uiw/codemirror-theme-vscode'
import { computed, watch } from 'vue'

import { appearance } from '../preferences'
import { codeTheme, highlightSyntax } from './reader'

// UIW's full extensions also set fonts and draw their own selection backgrounds.
function palette(dark: boolean, settings: typeof defaultSettingsGithubLight, styles: TagStyle[]) {
  return {
    base: EditorView.theme({
      '&': {
        '--surface': settings.background ?? null,
        '--ink': settings.foreground ?? null,
        '--subtle': settings.gutterForeground ?? null,
      },
    }, { dark }),
    syntax: syntaxHighlighting(HighlightStyle.define(styles)),
  }
}

const themes = {
  github: {
    light: palette(false, defaultSettingsGithubLight, githubLightStyle),
    dark: palette(true, defaultSettingsGithubDark, githubDarkStyle),
  },
  vscode: {
    light: palette(false, defaultSettingsVscodeLight, vscodeLightStyle),
    // UIW uses the variable color for plain text. Match Dark+'s editor.foreground instead.
    // https://github.com/microsoft/vscode/blob/main/extensions/theme-defaults/themes/dark_vs.json#L7
    dark: palette(true, { ...defaultSettingsVscodeDark, foreground: '#d4d4d4' }, vscodeDarkStyle),
  },
}
const current = computed(() => {
  const { base, syntax } = themes[codeTheme.value][appearance.value]
  return highlightSyntax.value ? [base, syntax] : base
})

export function useCodeTheme(view: () => EditorView | undefined) {
  const theme = new Compartment()
  watch(current, extension => view()?.dispatch({ effects: theme.reconfigure(extension) }))
  return () => theme.of(current.value)
}
