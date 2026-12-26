import { computed, ref, shallowRef, watchEffect } from 'vue'
import { createI18n } from 'vue-i18n'

import en from '../locales/en'
import zhCN from '../locales/zh-CN'

type MessageSchema = typeof en
declare module 'vue-i18n' {
  interface DefineLocaleMessage extends MessageSchema {}
}

const messages = { en, 'zh-CN': zhCN }
const languages = { en: 'English', 'zh-CN': '简体中文' } satisfies Record<keyof typeof messages, string>
type Locale = keyof typeof languages
export type Language = 'auto' | Locale
export const themes = ['system', 'light', 'dark'] as const
export type Theme = typeof themes[number]

export const locales = Object.keys(languages) as Locale[]
export const languageNames = languages

function browserLocale(): Locale {
  for (const tag of navigator.languages) {
    const primary = tag.split('-')[0]?.toLowerCase()
    const match = locales.find(code => code === tag || code.split('-')[0] === primary)
    if (match) return match
  }
  return 'en'
}

export function preference<T>(
  key: string,
  options: readonly T[] | ((saved: string) => T | undefined),
  fallback: T,
  serialize: (value: T) => string = String,
  storage: 'localStorage' | 'sessionStorage' = 'localStorage',
) {
  const value = shallowRef<T>(fallback)
  function load() {
    try {
      const saved = window[storage].getItem(key)
      const parsed = typeof options === 'function'
        ? saved === null ? undefined : options(saved)
        : options.find(option => String(option) === saved)
      value.value = parsed ?? fallback
    } catch {
      // A browser may block storage. Keep the current tab's preference.
    }
  }
  load()
  if (storage === 'localStorage') {
    window.addEventListener('storage', event => {
      if (event.key === key || event.key === null) load()
    })
  }
  const selected = computed<T>({
    get: () => value.value,
    set(next: T) {
      value.value = next
      try {
        window[storage].setItem(key, serialize(next))
      } catch {
        // The selection still applies to this tab.
      }
    },
  })
  return Object.assign(selected, { key: key.slice('porthole.'.length), options, defaultValue: fallback } as const)
}

export const language = preference<Language>('porthole.language', ['auto', ...locales], 'auto')
export const theme = preference<Theme>('porthole.theme', themes, 'system')
export const autoRefresh = preference('porthole.autoRefresh', [true, false], true)
export const refreshOptions = {
  files: preference('porthole.files.autoRefresh', [true, false], true),
  git: preference('porthole.git.autoRefresh', [true, false], true),
}
export type RefreshKind = keyof typeof refreshOptions

export function autoRefreshEnabled(kind: RefreshKind) {
  return autoRefresh.value && refreshOptions[kind].value
}

export const changeView = preference('porthole.changes.view', ['tree', 'list'] as const, 'tree')
export const densities = ['auto', 'comfortable', 'compact'] as const
export const density = preference('porthole.density', densities, 'auto')

// Recheck when switching back to Auto, never in response to a device change.
export const compactDensity = computed(() => density.value === 'auto'
  ? matchMedia('(any-pointer: fine)').matches
  : density.value === 'compact')
watchEffect(() => { document.documentElement.dataset.density = compactDensity.value ? 'compact' : 'comfortable' })

const preferred = ref(browserLocale())
window.addEventListener('languagechange', () => { preferred.value = browserLocale() })

export const currentLocale = computed(() => language.value === 'auto' ? preferred.value : language.value)
export const i18n = createI18n({ legacy: false, messages, locale: preferred.value, fallbackLocale: 'en' })
watchEffect(() => {
  i18n.global.locale.value = currentLocale.value
  document.documentElement.lang = currentLocale.value
})

const system = window.matchMedia('(prefers-color-scheme: dark)')
const dark = ref(system.matches)
system.addEventListener('change', event => { dark.value = event.matches })
export const appearance = computed(() => theme.value === 'system' ? (dark.value ? 'dark' : 'light') : theme.value)
watchEffect(() => { document.documentElement.dataset.theme = appearance.value })
