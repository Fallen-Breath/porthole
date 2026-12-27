import { descending, sortBy } from '../files/listing'
import { languageOptions } from '../reader/syntax'
import { tabLimit } from '../tabs/panes'
import { i18n } from '.'
import { associations, languageName } from './associations'
import { plainText, validPattern } from './languageRules'
import { groups, groupSettings, sortDescription, type ChangeSection, type Preference } from './settings'

const preferences = new Map<string, Preference>()
for (const group of groups) {
  for (const item of groupSettings(group)) {
    // Sort field and direction share a control, but each may be imported on its own.
    for (const source of 'source' in item ? [item.source] : [sortBy, descending]) {
      preferences.set(source.key, source)
    }
  }
}

const schemaVersion = 1
const languages = new Set([plainText, ...languageOptions.map(language => language.name)])
export type ImportedSettings = ReadonlyMap<Preference, unknown>
export type ValidationError = {
  error: 'syntax' | 'format' | 'version' | 'empty' | 'unknown' | 'invalid'
  key?: string
}
export type Validation = { values: ImportedSettings } | ValidationError

export function snapshot(modifiedOnly = false) {
  const data: Record<string, unknown> = { schemaVersion }
  for (const source of preferences.values()) {
    if (modifiedOnly && source.value === source.defaultValue) continue
    data[source.key] = source === associations ? Object.fromEntries(associations.value) : source.value
  }
  return data
}

export function exportSettings(modifiedOnly: boolean) {
  const data = snapshot(modifiedOnly)
  // A file with only schemaVersion has no settings to import.
  return Object.keys(data).length === 1 ? '' : JSON.stringify(data, null, 2)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function decode(source: Preference, value: unknown) {
  if (source === associations) {
    if (!isRecord(value)) return
    const rules = new Map<string, string>()
    for (const [pattern, language] of Object.entries(value)) {
      if (!validPattern(pattern) || typeof language !== 'string' || !languages.has(language)) return
      rules.set(pattern, language)
    }
    return rules.size ? rules : associations.defaultValue
  }
  // Local storage holds strings. Check the JSON type before using the numeric parsers.
  if (typeof source.options === 'function') {
    if (typeof value === 'number' && Number.isFinite(value)) return source.options(String(value))
  } else if (source.options.includes(value)) return value
}

export function validateBackup(data: unknown): Validation {
  if (!isRecord(data)) return { error: 'format' }
  if ('schemaVersion' in data && data.schemaVersion !== schemaVersion) return { error: 'version', key: 'schemaVersion' }
  const values = new Map<Preference, unknown>()
  for (const [key, value] of Object.entries(data)) {
    if (key === 'schemaVersion') continue
    const source = preferences.get(key)
    if (!source) return { error: 'unknown', key }
    const decoded = decode(source, value)
    if (decoded === undefined) return { error: 'invalid', key }
    values.set(source, decoded)
  }
  return values.size ? { values } : { error: 'empty' }
}

export function parseBackup(text: string): Validation {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { error: 'syntax' }
  }
  return validateBackup(data)
}

// Each decoded value is stored under the preference that validated it.
function selected<T>(values: ImportedSettings, source: Preference<T>): T {
  return (values.get(source) ?? source.value) as T
}

export function backupChanges(values: ImportedSettings, overwrite: boolean) {
  const sections: ChangeSection[] = []
  function change(title: string, current: string, incoming: string) {
    return overwrite ? { title, before: incoming, after: current } : { title, before: current, after: incoming }
  }
  for (const group of groups) {
    const items: ChangeSection['items'] = []
    for (const item of groupSettings(group)) {
      if (!('source' in item)) {
        const field = selected(values, sortBy)
        const desc = selected(values, descending)
        if (field !== sortBy.value || desc !== descending.value) {
          items.push(change(item.title, item.current, sortDescription(field, desc)))
        }
      } else if (item.source === associations) {
        const here = associations.value
        const incoming = selected(values, associations)
        if (here === incoming) continue
        const [from, to] = overwrite ? [incoming, here] : [here, incoming]
        for (const title of new Set([...from.keys(), ...to.keys()])) {
          const old = from.get(title)
          const next = to.get(title)
          if (old === next) continue
          items.push({
            title, before: old ? languageName(old) : '—',
            after: next ? languageName(next) : i18n.global.t('backup.removed'),
          })
        }
      } else {
        const next = selected(values, item.source)
        if (next !== item.source.value) items.push(change(item.title, item.current, item.format(next)))
      }
    }
    if (items.length) sections.push({ group, items })
  }
  return sections
}

export function applyBackup(values: ImportedSettings, setLimit: (limit: number) => void) {
  for (const [source, value] of values) {
    if (source.value === value) continue
    if (source === tabLimit) setLimit(selected(values, tabLimit))
    else source.value = value
  }
}
