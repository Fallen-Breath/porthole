import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { watch } from 'vue'

import { plainText } from '../preferences/languageRules.ts'

const byName = new Map(languages.map(language => [language.name, language]))
export const languageOptions = [...languages].sort((a, b) => a.name.localeCompare(b.name, 'en'))

export function detectLanguage(path: string, firstLine: string) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const match = LanguageDescription.matchFilename(languages, name)
  if (match || !firstLine.startsWith('#!')) return match

  const command = /^#!\s*(?:\S+\/)?(?:env\s+(?:-S\s+)?)?([a-z]+)[\d.]*(?:\s|$)/i.exec(firstLine)?.[1]
  return command ? LanguageDescription.matchLanguageName(languages, command, false) : null
}

export type LanguageMode = ReturnType<typeof languageMode>

export function languageMode(
  path: string, firstLine: string, rules: ReadonlyMap<string, string>, temporary: ReadonlyMap<string, string>,
) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  // Try the longest suffix first, e.g. *.d.ts before *.ts.
  let extension = ''
  for (let dot = name.indexOf('.', 1); dot > 0 && dot < name.length - 1; dot = name.indexOf('.', dot + 1)) {
    extension = '*' + name.slice(dot)
    if (rules.has(extension)) break
  }
  const pattern = [path, name, extension].find(key => rules.has(key))
  const automatic = pattern ? rules.get(pattern)! : detectLanguage(name, firstLine)?.name ?? plainText
  const manual = temporary.get(path)
  const language = manual ?? automatic
  return { path, name, extension, pattern, automatic, manual, language, syntax: byName.get(language) ?? null }
}

export function useSyntax(
  current: () => EditorView | undefined,
  syntax: () => LanguageDescription | null,
  failed: () => void,
) {
  const slot = new Compartment()
  watch(syntax, async (mode, _, onCleanup) => {
    current()?.dispatch({ effects: slot.reconfigure(mode?.support?.language ?? []) })
    if (!mode || mode.support) return
    let active = true
    onCleanup(() => { active = false })
    try {
      const support = await mode.load()
      if (active) current()?.dispatch({ effects: slot.reconfigure(support.language) })
    } catch {
      if (active) failed()
    }
  }, { immediate: true })
  return () => slot.of(syntax()?.support?.language ?? [])
}
