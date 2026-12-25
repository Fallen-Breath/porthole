import type { InjectionKey } from 'vue'

import { compact, descending, foldersFirst, showHidden, sortBy, view } from '../files/listing'
import { diffWrap, wrap } from '../reader/reader'
import { includeHidden, useGitignore } from '../search/search'
import { tabLimit } from '../tabs/panes'
import { autoRefresh, changeView, density, i18n, language, languageNames, refreshOptions, theme, type RefreshKind } from '.'

type RefreshSettingsEntry = { kind: RefreshKind; focusControl: boolean }
export type SettingsEntry = 'default' | RefreshSettingsEntry
export const openRefreshSettingsKey: InjectionKey<(entry: RefreshSettingsEntry) => void> = Symbol()

const { t } = i18n.global

export interface Setting {
  readonly title: string
  readonly modified: boolean
  readonly current: string
  readonly initial: string
  reset(): void
}

type Preference<T> = { value: T; readonly defaultValue: T }

function setting<T>(title: string, source: Preference<T>, format: (value: T) => string) {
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

function sortDescription(field: string, desc: boolean) {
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
    wrap: checkbox('preferences.wrapSource', wrap),
    diffWrap: checkbox('preferences.wrapDiff', diffWrap),
    tabLimit: setting('tabs.settings.limit', tabLimit, value => value ? String(value) : t('tabs.settings.unlimited')),
  },
  search: {
    includeHidden: checkbox('search.hidden', includeHidden),
    useGitignore: checkbox('search.useGitignore', useGitignore),
  },
  changes: {
    view: setting('preferences.changeView', changeView, value => t(value === 'tree' ? 'preferences.tree' : 'preferences.flat')),
  },
}

export type Checkbox = ReturnType<typeof checkbox>
export type ListView = typeof settings.files.view
export type Group = keyof typeof settings
export const groups = Object.keys(settings) as Group[]

export function modifiedSettings(group: Group): Setting[] {
  const items: Setting[] = Object.values(settings[group])
  return items.filter(item => item.modified)
}
