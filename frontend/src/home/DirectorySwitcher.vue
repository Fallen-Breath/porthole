<script setup lang="ts">
import { ChevronDown, FolderOpen } from '@lucide/vue'
import { PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BusyButton from '../BusyButton.vue'
import { session } from '../auth/session'
import type { DirectoryFailure } from '../files/directory'
import type { RecentDirectories } from '../history'
import { PopoverContent } from '../overlays'
import LocationRow from './LocationRow.vue'
import type { Favorites } from './locations'

const props = defineProps<{
  root: string
  favorites: Favorites
  recent: RecentDirectories
  opening?: string
  failure?: DirectoryFailure
}>()
const emit = defineEmits<{ open: [path: string]; cancel: []; choose: [] }>()
const { t } = useI18n()
const trigger = useTemplateRef('trigger')
const expanded = ref(false)
const groups = computed(() => [
  { title: 'favorites.title', list: props.favorites, error: 'favorites.loadFailed', items: props.favorites.items },
  {
    title: 'recent.folders.title', list: props.recent, error: 'recent.folders.loadFailed',
    items: props.recent.items?.filter(item => !props.favorites.byPath.has(item.path)),
  },
])

watch(() => props.root, () => { expanded.value = false })

function choose() {
  expanded.value = false
  emit('cancel')
  trigger.value?.focus({ preventScroll: true })
  emit('choose')
}

function toggle(open: boolean) {
  expanded.value = open
  if (!open) return emit('cancel')
  // Use the cached list immediately. If signed out, opening a destination requests sign-in.
  if (session.state !== 'expired') {
    void props.favorites.load()
    void props.recent.load()
  }
}
</script>

<template>
  <PopoverRoot :open="expanded" @update:open="toggle">
    <PopoverTrigger as-child>
      <button ref="trigger" class="switch-folder" :title="t('home.switchFolder')">
        <span><slot /></span>
        <ChevronDown :size="17" />
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent class="workspace-popover directory-switcher" align="start" :side-offset="4" :collision-padding="8"
                      :aria-label="t('home.switchFolder')">
        <button class="toolbar-button choose" @click="choose">
          <FolderOpen :size="18" />{{ t('home.openOtherFolder') }}
        </button>
        <div class="shortcuts">
          <template v-for="({ title, list, error, items }, index) in groups" :key="index">
            <h3 v-if="items?.length || list.loadFailed">{{ t(title) }}</h3>
            <div v-if="list.loadFailed" class="folder-error" role="alert">
              {{ t(list.items ? 'common.refreshFailed' : error) }}
              <BusyButton :busy="list.loading" :disabled="list === favorites && !!list.saving" @click="list.load">
                {{ t('common.retry') }}
              </BusyButton>
            </div>
            <ul v-if="items?.length" class="density-aware">
              <LocationRow v-for="{ path } in items" :key="path" class="shortcut"
                           :path="path" :favorite="favorites.byPath.get(path)" :current="path === root"
                           :opening="opening" :failure="failure" @cancel="emit('cancel')"
                           @open="path === root ? toggle(false) : emit('open', path)" />
            </ul>
          </template>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style scoped>
.switch-folder {
  display: flex;
  gap: var(--title-spacing);
  align-items: center;
  min-width: 0;
  min-height: var(--control-size);
  padding-inline: var(--title-spacing);
  border-radius: 9px;
  color: var(--accent);
}

.switch-folder span {
  color: var(--ink);
  font-size: 16px;
  font-weight: 650;
  line-height: 24px;
  white-space: pre;
  text-overflow: ellipsis;
  overflow: hidden;
}

.switch-folder svg {
  flex: none;
}

.switch-folder:hover, .switch-folder[data-state="open"] {
  background: var(--soft);
}

.choose {
  color: var(--accent);
  justify-content: flex-start;
  gap: 12px;
}

.shortcuts:not(:empty) {
  border-top: 1px solid var(--border);
  margin-top: 4px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

h3 {
  padding: 7px 10px 3px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
}

.folder-error {
  padding: 0 10px;
}
</style>
