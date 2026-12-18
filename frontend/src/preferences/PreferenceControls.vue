<script setup lang="ts">
import { Check, ChevronDown, Languages, Monitor, MonitorSmartphone, Moon, Palette, Rows2, Rows4, Sun } from '@lucide/vue'
import {
  DropdownMenuItemIndicator, DropdownMenuLabel, DropdownMenuPortal, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuRoot, DropdownMenuTrigger,
} from 'reka-ui'
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { DropdownMenuContent } from '../overlays'
import { currentLocale, densities, density, language, languageNames, locales, theme } from '.'

const { t } = useI18n()
const themes = { system: Monitor, light: Sun, dark: Moon }
const densityIcons = { auto: MonitorSmartphone, comfortable: Rows2, compact: Rows4 }

const wide = window.matchMedia('(min-width: 48rem)')
const narrow = ref(!wide.matches)
const menuLabel = computed(() => t(narrow.value ? 'preferences.appearance' : 'preferences.density.title'))

function updateLayout() {
  narrow.value = !wide.matches
}
wide.addEventListener('change', updateLayout)
onUnmounted(() => wide.removeEventListener('change', updateLayout))
</script>

<template>
  <div class="flex shrink-0 items-center gap-1 sm:gap-3">
    <DropdownMenuRoot :modal="false">
      <DropdownMenuTrigger class="toolbar-button" :aria-label="t('preferences.language')" :title="t('preferences.language')">
        <Languages :size="19" />
        <template v-if="!narrow">
          <span>{{ languageNames[currentLocale] }}</span>
          <ChevronDown :size="14" />
        </template>
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent class="preference-menu" align="end" :side-offset="6" :collision-padding="8">
          <DropdownMenuRadioGroup v-model="language">
            <DropdownMenuRadioItem class="preference-item" value="auto">
              {{ t('preferences.automatic') }}
              <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem v-for="code in locales" :key="code" class="preference-item"
                                   :value="code" :lang="code">
              {{ languageNames[code] }}
              <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>

    <div class="flex" :class="{ 'theme-controls': !narrow }">
      <div v-if="!narrow" class="theme-switch" role="radiogroup" :aria-label="t('preferences.theme.title')">
        <label v-for="(icon, option) in themes" :key="option" :title="t('preferences.theme.' + option)">
          <input v-model="theme" type="radio" name="theme" :value="option" :aria-label="t('preferences.theme.' + option)">
          <component :is="icon" :size="18" />
        </label>
      </div>
      <DropdownMenuRoot :key="narrow ? 'narrow' : 'wide'" :modal="false">
        <DropdownMenuTrigger :class="narrow ? 'toolbar-button' : 'density-button'"
                             :aria-label="menuLabel" :title="menuLabel">
          <Palette v-if="narrow" :size="20" />
          <ChevronDown v-else :size="16" />
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent class="preference-menu" align="end" :align-offset="-8" :side-offset="9" :collision-padding="8">
            <template v-if="narrow">
              <DropdownMenuLabel class="menu-title">{{ t('preferences.theme.title') }}</DropdownMenuLabel>
              <DropdownMenuRadioGroup v-model="theme" :aria-label="t('preferences.theme.title')">
                <DropdownMenuRadioItem v-for="(icon, option) in themes" :key="option"
                                       class="preference-item" :value="option">
                  <component :is="icon" :size="17" />
                  {{ t('preferences.theme.' + option) }}
                  <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </template>
            <DropdownMenuLabel class="menu-title">{{ t('preferences.density.title') }}</DropdownMenuLabel>
            <DropdownMenuRadioGroup v-model="density" :aria-label="t('preferences.density.title')">
              <DropdownMenuRadioItem v-for="option in densities" :key="option" class="preference-item" :value="option">
                <component :is="densityIcons[option]" :size="17" />
                {{ t('preferences.density.' + option) }}
                <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </div>
  </div>
</template>

<style scoped>
.toolbar-button[data-state="open"] {
  color: var(--accent);
  background: var(--soft);
}

:global(.preference-menu) {
  z-index: 10;
  min-width: 11rem;
  max-height: var(--reka-dropdown-menu-content-available-height);
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 6px 24px rgb(10 32 69 / 15%);
}

.menu-title {
  padding: 6px 12px 2px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
}

[role="group"] + .menu-title {
  margin-top: 4px;
  padding-top: 9px;
  border-top: 1px solid var(--border);
}

.preference-item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--control-size);
  padding: 0 12px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 14px;
  outline: none;
}

.preference-item > span {
  margin-left: auto;
}

.preference-item[data-state="checked"] {
  color: var(--accent);
  font-weight: 600;
}

.preference-item[data-highlighted] {
  background: var(--selected);
}

.theme-controls {
  padding: 3px;
  border-radius: 12px;
  background: var(--soft);
}

.theme-switch {
  display: flex;
}

.theme-switch label, .density-button {
  position: relative;
  display: grid;
  place-items: center;
  width: 36px;
  height: calc(var(--control-size) - 6px);
  border-radius: 9px;
  color: var(--muted);
}

.density-button {
  margin-left: 5px;
}

.density-button::before {
  content: '';
  position: absolute;
  inset: 5px auto 5px -3px;
  width: 1px;
  background: color-mix(in srgb, var(--muted) 25%, transparent);
}

.theme-switch input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
  opacity: 0;
}

.theme-switch label:has(:checked), .density-button[data-state="open"] {
  background: var(--surface);
  color: var(--accent);
  box-shadow: 0 1px 4px rgb(10 32 69 / 16%);
}

.theme-switch label:has(:focus-visible) {
  outline: 2px solid var(--accent);
}

@media (hover: hover) {
  .theme-switch label:hover, .density-button:hover {
    color: var(--accent);
  }
}
</style>
