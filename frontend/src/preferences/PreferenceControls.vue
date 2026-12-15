<script setup lang="ts">
import { Check, ChevronDown, Languages, Monitor, Moon, Sun } from '@lucide/vue'
import {
  DropdownMenuContent, DropdownMenuItemIndicator, DropdownMenuPortal, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuRoot, DropdownMenuTrigger,
} from 'reka-ui'
import { onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { appearance, currentLocale, language, languageNames, locales, theme } from '.'

const { t } = useI18n()
const themes = { system: Monitor, light: Sun, dark: Moon }

const wide = window.matchMedia('(min-width: 40rem)')
const compact = ref(!wide.matches)
function updateLayout() {
  compact.value = !wide.matches
}
wide.addEventListener('change', updateLayout)
onUnmounted(() => wide.removeEventListener('change', updateLayout))
</script>

<template>
  <div class="flex shrink-0 items-center gap-1 sm:gap-3">
    <DropdownMenuRoot v-for="kind in compact ? ['language', 'theme'] : ['language']" :key="kind" :modal="false">
      <DropdownMenuTrigger class="toolbar-button" :aria-label="t(kind)" :title="t(kind)">
        <template v-if="kind === 'language'">
          <Languages :size="19" />
          <template v-if="!compact">
            <span>{{ languageNames[currentLocale] }}</span>
            <ChevronDown :size="14" />
          </template>
        </template>
        <component :is="themes[appearance]" v-else :size="20" />
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent class="preference-menu" align="end" :side-offset="6" :collision-padding="8">
          <DropdownMenuRadioGroup v-if="kind === 'language'" v-model="language">
            <DropdownMenuRadioItem class="preference-item" value="auto">
              {{ t('automatic') }}
              <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem v-for="code in locales" :key="code" class="preference-item"
                                   :value="code" :lang="code">
              {{ languageNames[code] }}
              <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuRadioGroup v-else v-model="theme">
            <DropdownMenuRadioItem v-for="(icon, option) in themes" :key="option"
                                   class="preference-item" :value="option">
              <component :is="icon" :size="17" />
              {{ t(option) }}
              <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>

    <div v-if="!compact" class="theme-switch" role="radiogroup" :aria-label="t('theme')">
      <label v-for="(icon, option) in themes" :key="option" :title="t(option)">
        <input v-model="theme" type="radio" name="theme" :value="option" :aria-label="t(option)">
        <component :is="icon" :size="18" />
      </label>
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

.preference-item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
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

.theme-switch {
  display: flex;
  padding: 3px;
  border-radius: 12px;
  background: var(--soft);
}

.theme-switch label {
  position: relative;
  display: grid;
  place-items: center;
  width: 36px;
  height: 38px;
  border-radius: 9px;
  color: var(--muted);
}

.theme-switch input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
  opacity: 0;
}

.theme-switch label:has(:checked) {
  background: var(--surface);
  color: var(--accent);
  box-shadow: 0 1px 4px rgb(10 32 69 / 16%);
}

.theme-switch label:has(:focus-visible) {
  outline: 2px solid var(--accent);
}

@media (hover: hover) {
  .theme-switch label:hover {
    color: var(--accent);
  }
}
</style>
