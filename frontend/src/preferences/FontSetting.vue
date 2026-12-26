<script setup lang="ts">
import { Check } from '@lucide/vue'
import {
  DropdownMenuGroup, DropdownMenuItemIndicator, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
} from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { availableLocalFonts, bundledFonts, checkLocalFonts, codeFont } from '../reader/fonts'
import DropdownSetting from './DropdownSetting.vue'
import { settings } from './settings'

const { t } = useI18n()
const { font } = settings.reading
</script>

<template>
  <DropdownSetting :item="font" @open="checkLocalFonts">
    <DropdownMenuRadioGroup v-model="codeFont" :aria-label="font.title">
      <DropdownMenuRadioItem class="preference-item" value="system">
        {{ font.initial }}
        <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
      </DropdownMenuRadioItem>
      <template v-for="(names, group) in { bundled: bundledFonts, local: availableLocalFonts }" :key="group">
        <DropdownMenuGroup v-if="names.length">
          <DropdownMenuLabel class="group-label">{{ t('preferences.font.' + group) }}</DropdownMenuLabel>
          <DropdownMenuRadioItem v-for="name in names" :key="name" class="preference-item" :value="name">
            {{ name }}
            <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
          </DropdownMenuRadioItem>
        </DropdownMenuGroup>
      </template>
    </DropdownMenuRadioGroup>
  </DropdownSetting>
</template>

<style scoped>
.group-label {
  border-top: 1px solid var(--border);
  margin: 4px 8px 0;
  padding: 8px 4px 4px;
  color: var(--muted);
  font-size: 13px;
  font-weight: 550;
}
</style>
