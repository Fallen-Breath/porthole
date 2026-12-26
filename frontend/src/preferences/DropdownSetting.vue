<script setup lang="ts" generic="T extends string | number">
import { Check, ChevronDown } from '@lucide/vue'
import {
  DropdownMenuItemIndicator, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuRoot, DropdownMenuTrigger,
} from 'reka-ui'
import { ref } from 'vue'

import { DropdownMenuContent } from '../overlays'
import SettingName from './SettingName.vue'
import type { Setting } from './settings'

defineProps<{
  item: Setting & { source: { value: T }; format(value: T): string }
  options?: readonly T[]
}>()
const emit = defineEmits<{ open: [] }>()
const open = ref(false)
</script>

<template>
  <div class="dropdown-setting" role="group">
    <SettingName :item />
    <DropdownMenuRoot v-model:open="open" @update:open="$event && emit('open')">
      <DropdownMenuTrigger class="picker" :aria-label="item.title + ' ' + item.current">
        {{ item.current }}<ChevronDown :size="16" />
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent class="preference-menu setting-menu" align="end" :side-offset="5" :collision-padding="8"
                             @escape-key-down.prevent="open = false">
          <DropdownMenuRadioGroup v-model="item.source.value" :aria-label="item.title">
            <slot>
              <DropdownMenuRadioItem v-for="option in options" :key="option" class="preference-item" :value="option">
                {{ item.format(option) }}
                <DropdownMenuItemIndicator><Check :size="17" /></DropdownMenuItemIndicator>
              </DropdownMenuRadioItem>
            </slot>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  </div>
</template>

<style scoped>
.dropdown-setting {
  display: grid;
  grid-template-columns: minmax(min-content, 1fr) minmax(0, clamp(11rem, 50%, 16rem));
  align-items: center;
  gap: 12px 6px;
  margin-bottom: 16px;
}
.setting-name { line-height: 1.4; }

@container (width < 18rem) {
  .dropdown-setting { grid-template-columns: 1fr; }
}

.picker {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  min-height: var(--control-size);
  padding: 6px 12px;
  border: 1px solid var(--input-border);
  border-radius: 9px;
  text-align: left;
  font-size: 14px;
}
.picker svg { flex: none; color: var(--muted); }
.picker[data-state="open"] { border-color: var(--accent); }
:global(.preference-menu.setting-menu) {
  z-index: 21;
  width: max-content;
  min-width: var(--reka-dropdown-menu-trigger-width);
  max-width: calc(100vw - 16px);
}
</style>
