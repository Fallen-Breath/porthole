<script setup lang="ts">
import { LoaderCircle, LogOut, Menu, Settings } from '@lucide/vue'
import { PopoverClose, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { session } from './auth/session'
import { PopoverContent } from './overlays'
import { theme } from './preferences'
import { themeIcons } from './preferences/themeIcons'

const emit = defineEmits<{ settings: [] }>()
const { t } = useI18n()
const trigger = useTemplateRef('trigger')
const signingOut = computed(() => session.pending === 'logout')
const label = computed(() => t(signingOut.value ? 'auth.signingOut' : 'preferences.menu'))

function openSettings() {
  trigger.value?.focus({ preventScroll: true })
  emit('settings')
}
</script>

<template>
  <PopoverRoot>
    <PopoverTrigger as-child>
      <button ref="trigger" class="toolbar-button" :title="label" :aria-label="label"
              :disabled="signingOut" :aria-busy="signingOut">
        <LoaderCircle v-if="signingOut" :size="19" class="animate-spin" />
        <Menu v-else :size="20" />
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent class="workspace-popover site-menu" align="end" :side-offset="6" :collision-padding="8"
                      :aria-label="t('preferences.menu')">
        <fieldset>
          <legend>{{ t('preferences.theme.title') }}</legend>
          <div class="segmented-control">
            <label v-for="(icon, option) in themeIcons" :key="option">
              <input v-model="theme" type="radio" name="menu-theme" :value="option">
              <component :is="icon" :size="16" />
              {{ t('preferences.theme.' + option) }}
            </label>
          </div>
        </fieldset>
        <hr>
        <PopoverClose aria-haspopup="dialog" @click="openSettings">
          <Settings :size="18" />{{ t('preferences.title') }}
        </PopoverClose>
        <template v-if="session.state === 'authenticated'">
          <hr>
          <PopoverClose @click="session.logout()"><LogOut :size="18" />{{ t('auth.signOut') }}</PopoverClose>
        </template>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style scoped>
:global(.site-menu) {
  width: min(320px, 100vw - 16px);
  overflow-y: auto;
  font-size: 14px;
}

fieldset { margin: 4px 8px 8px; }
legend { margin-bottom: 6px; font-size: 13px; color: var(--muted); }
.segmented-control label:first-child { flex: 1.4; }
hr { margin: 4px 0; border-color: var(--border); }

.site-menu button {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-inline: 12px;
  min-height: var(--control-size);
  border-radius: 8px;
}

@media (hover: hover) {
  .site-menu button:hover { color: var(--accent); background: var(--soft); }
}
</style>
