<script setup lang="ts">
import { Check, Palette } from '@lucide/vue'
import {
  DropdownMenuItemIndicator, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuRoot, DropdownMenuTrigger,
} from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { DropdownMenuContent } from '../overlays'
import { theme } from '.'
import { themeIcons } from './themeIcons'

const { t } = useI18n()
</script>

<template>
  <DropdownMenuRoot :modal="false">
    <DropdownMenuTrigger class="toolbar-button" :aria-label="t('preferences.theme.title')" :title="t('preferences.theme.title')">
      <Palette :size="20" />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent class="preference-menu" align="end" :side-offset="6" :collision-padding="8">
        <DropdownMenuRadioGroup v-model="theme" :aria-label="t('preferences.theme.title')">
          <DropdownMenuRadioItem v-for="(icon, option) in themeIcons" :key="option" class="preference-item" :value="option">
            <component :is="icon" :size="17" />
            {{ t('preferences.theme.' + option) }}
            <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
