import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { tags } from '@lezer/highlight'

export function detectLanguage(path: string, firstLine: string) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const match = LanguageDescription.matchFilename(languages, name)
  if (match || !firstLine.startsWith('#!')) return match

  const command = /^#!\s*(?:\S+\/)?(?:env\s+(?:-S\s+)?)?([a-z]+)[\d.]*(?:\s|$)/i.exec(firstLine)?.[1]
  return command ? LanguageDescription.matchLanguageName(languages, command, false) : null
}

export const highlighting = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.meta], color: 'light-dark(#7841aa, #c7a3ff)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'light-dark(#006c77, #75d4dc)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.heading, tags.link], color: 'var(--accent)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'light-dark(#925018, #f3b780)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'light-dark(#ab334a, #ff99a9)' },
  { tag: [tags.string, tags.regexp, tags.character], color: 'light-dark(#16744d, #87d9a5)' },
  { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
]))
