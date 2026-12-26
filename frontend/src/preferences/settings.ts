import type { InjectionKey } from 'vue'

import { compact, descending, foldersFirst, showHidden, sortBy, view } from '../files/listing'
import { codeFont, unavailableFont } from '../reader/fonts'
import {
  codeTheme, diffWrap, fontSize, highlightSyntax, ignoreWhitespace, lineHeight, showIndentGuides, showLineNumbers, tabWidth,
  whitespace, wrap, wrapIndent,
} from '../reader/reader'
import { includeHidden, useGitignore } from '../search/search'
import { tabLimit } from '../tabs/panes'
import { autoRefresh, changeView, density, i18n, language, languageNames, refreshOptions, theme, type RefreshKind } from '.'
import { associations } from './associations'

type RefreshSettingsEntry = { kind: RefreshKind; focusControl: boolean }
export type SettingsEntry = 'default' | 'associations' | RefreshSettingsEntry
export const openSettingsKey: InjectionKey<(entry: SettingsEntry) => void> = Symbol()

const { t } = i18n.global

export interface Setting {
  readonly title: string
  readonly modified: boolean
  readonly current: string
  readonly initial: string
  reset(): void
}

export interface Preference<T = unknown> {
  value: T
  readonly key: string
  readonly defaultValue: T
  readonly options: readonly T[] | ((saved: string) => T | undefined)
}

function setting<T extends Preference<unknown>>(title: string, source: T, format: (value: T['value']) => string) {
  return {
    source, format,
    get title() { return t(title) },
    get modified() { return source.value !== source.defaultValue },
    get current() { return format(source.value) },
    get initial() { return format(source.defaultValue) },
    reset() { source.value = source.defaultValue },
  }
}

function checkbox(title: string, source: Preference<boolean>) {
  return setting(title, source, checked => t(checked ? 'preferences.on' : 'preferences.off'))
}

export function sortDescription(field: string, desc: boolean) {
  return t('files.fields.' + field) + ' ' + t(desc ? 'files.options.descending' : 'files.options.ascending')
}

// The field and direction share one control and one reset action.
const sort: Setting = {
  get title() { return t('files.options.sortBy') },
  get modified() { return sortBy.value !== sortBy.defaultValue || descending.value !== descending.defaultValue },
  get current() { return sortDescription(sortBy.value, descending.value) },
  get initial() { return sortDescription(sortBy.defaultValue, descending.defaultValue) },
  reset() {
    sortBy.value = sortBy.defaultValue
    descending.value = descending.defaultValue
  },
}

export const settings = {
  appearance: {
    theme: setting('preferences.theme.shortTitle', theme, value => t('preferences.theme.' + value)),
    density: setting('preferences.density.title', density, value => t('preferences.density.' + value)),
  },
  general: {
    language: setting('preferences.language', language, value => value === 'auto' ? t('preferences.automatic') : languageNames[value]),
    autoRefresh: checkbox('preferences.autoRefresh', autoRefresh),
    autoRefreshFiles: checkbox('preferences.autoRefreshFiles', refreshOptions.files),
    autoRefreshGit: checkbox('preferences.autoRefreshGit', refreshOptions.git),
  },
  files: {
    view: setting('preferences.fileView', view, value => t('files.' + value)),
    sort,
    foldersFirst: checkbox('files.options.foldersFirst', foldersFirst),
    showHidden: checkbox('files.options.showHidden', showHidden),
    compact: checkbox('preferences.compactFolders', compact),
  },
  reading: {
    fontSize: setting('preferences.fontSize', fontSize, value => value + ' px'),
    lineHeight: setting('preferences.lineHeight', lineHeight, value => value.toFixed(1)),
    codeTheme: setting('preferences.codeTheme.title', codeTheme, value => t('preferences.codeTheme.' + value)),
    font: setting('preferences.font.title', codeFont, name => {
      if (name === 'system') return t('preferences.font.system')
      return unavailableFont(name) ? t('preferences.font.unavailable', { name }) : name
    }),
    tabWidth: setting('preferences.tabWidth', tabWidth, count => t('preferences.columns', { count })),
    wrapIndent: setting('preferences.wrapIndent.title', wrapIndent, value => t('preferences.wrapIndent.' + value)),
    whitespace: setting('preferences.whitespace.title', whitespace, value => t('preferences.whitespace.' + value)),
    wrap: checkbox('preferences.wrapSource', wrap),
    diffWrap: checkbox('preferences.wrapDiff', diffWrap),
    showIndentGuides: checkbox('preferences.showIndentGuides', showIndentGuides),
    showLineNumbers: checkbox('preferences.showLineNumbers', showLineNumbers),
    highlightSyntax: checkbox('preferences.syntaxHighlighting', highlightSyntax),
    tabLimit: setting('tabs.settings.limit', tabLimit, value => value ? String(value) : t('tabs.settings.unlimited')),
  },
  associations: {
    rules: setting('modes.rules', associations, table => t('modes.ruleCount', table.size)),
  },
  search: {
    includeHidden: checkbox('search.hidden', includeHidden),
    useGitignore: checkbox('search.useGitignore', useGitignore),
  },
  changes: {
    view: setting('preferences.changeView', changeView, value => t(value === 'tree' ? 'preferences.tree' : 'preferences.flat')),
    ignoreWhitespace: checkbox('preferences.ignoreWhitespace', ignoreWhitespace),
  },
}

export type Checkbox = ReturnType<typeof checkbox>
export type NumberSetting = typeof settings.reading.fontSize
export type ListView = typeof settings.files.view
export type Group = keyof typeof settings
export const groups = Object.keys(settings) as Group[]

interface SingleSetting extends Setting {
  source: Preference
  format(value: unknown): string
}

export function groupSettings(group: Group): (SingleSetting | typeof sort)[] {
  return Object.values(settings[group])
}

export function modifiedSettings(group: Group): Setting[] {
  return groupSettings(group).filter(item => item.modified)
}

export interface ChangeSection {
  group: Group
  items: { title: string; before: string; after: string }[]
}
