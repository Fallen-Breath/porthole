<script setup lang="ts">
import { Check, ChevronDown, Languages } from '@lucide/vue'
import {
  DropdownMenuItemIndicator, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuRoot, DropdownMenuTrigger,
} from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { DropdownMenuContent } from '../overlays'
import { currentLocale, language, languageNames, locales } from '.'

const { t } = useI18n()
</script>

<template>
  <DropdownMenuRoot :modal="false">
    <DropdownMenuTrigger class="toolbar-button" :aria-label="t('preferences.language')" :title="t('preferences.language')">
      <Languages :size="19" />
      <span class="hidden items-center gap-2 md:flex">
        <span>{{ languageNames[currentLocale] }}</span>
        <ChevronDown :size="14" />
      </span>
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
</template>
