import { displayPath } from '../files/directory'
import { i18n, preference } from '.'

export const plainText = 'Plain Text'

export function languageName(name: string) {
  return name === plainText ? i18n.global.t('reader.info.plainText') : name
}

function languageTable(key: string, storage: 'localStorage' | 'sessionStorage') {
  const empty: ReadonlyMap<string, string> = new Map()
  return preference<ReadonlyMap<string, string>>(key, saved => {
    const data = JSON.parse(saved)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    const entries = Object.entries(data).filter((entry): entry is [string, string] =>
      !!entry[0] && typeof entry[1] === 'string' && !!entry[1])
    return entries.length ? new Map(entries) : empty
  }, empty, table => JSON.stringify(Object.fromEntries(table)), storage)
}

export const associations = languageTable('porthole.reader.fileAssociations', 'localStorage')
// Switching folders clears the workspace snapshot, but keeps this browser tab's choices.
export const temporaryLanguages = languageTable('porthole.reader.temporaryLanguages', 'sessionStorage')

export function validPattern(key: string) {
  if (key.startsWith('/')) return key.slice(1).split('/').every(part => part && part !== '.' && part !== '..')
  const extension = key.startsWith('*.')
  const value = extension ? key.slice(2) : key
  return !!value && !/[/*?]/.test(value) && value !== '.' && value !== '..' && (!extension || !value.endsWith('.'))
}

export function setLanguage(table: typeof associations, key: string, language?: string, previousKey?: string) {
  const next = new Map(table.value)
  if (previousKey && previousKey !== key) next.delete(previousKey)
  if (language) next.set(key, language)
  else next.delete(key)
  table.value = next.size ? next : table.defaultValue
}

export function languageSource(file: { manual?: string; pattern?: string }) {
  const { t } = i18n.global
  if (file.manual) return t('modes.manual')
  if (file.pattern?.startsWith('/')) return t('modes.pathRule')
  if (file.pattern) return t('modes.rule', { pattern: displayPath(file.pattern) })
  return t('modes.automatic')
}
