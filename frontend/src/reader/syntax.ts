import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

export function detectLanguage(path: string, firstLine: string) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const match = LanguageDescription.matchFilename(languages, name)
  if (match || !firstLine.startsWith('#!')) return match

  const command = /^#!\s*(?:\S+\/)?(?:env\s+(?:-S\s+)?)?([a-z]+)[\d.]*(?:\s|$)/i.exec(firstLine)?.[1]
  return command ? LanguageDescription.matchLanguageName(languages, command, false) : null
}
