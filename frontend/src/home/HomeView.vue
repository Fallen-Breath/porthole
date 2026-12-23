<script setup lang="ts">
import {
  ArrowDown, ArrowUp, Ellipsis, FolderOpen, History, LoaderCircle, Pencil, ShieldOff, Star, X,
} from '@lucide/vue'
import {
  DialogTrigger, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger,
} from 'reka-ui'
import { ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BusyButton from '../BusyButton.vue'
import Coast from '../Coast.vue'
import HistoryActions from '../HistoryActions.vue'
import type { Favorite } from '../api/locations'
import { session } from '../auth/session'
import type { DirectoryFailure } from '../files/directory'
import { DropdownMenuContent } from '../overlays'
import { useRecentTime } from '../recentTime'
import FavoriteEditor from './FavoriteEditor.vue'
import FavoriteStar from './FavoriteStar.vue'
import LocationRow from './LocationRow.vue'
import type { RecentDirectories } from '../history'
import type { Favorites } from './locations'

const props = defineProps<{
  favorites: Favorites
  recent: RecentDirectories
  opening?: string
  failure?: DirectoryFailure
}>()
const emit = defineEmits<{ open: [path: string]; cancel: [] }>()
const { t } = useI18n()
const editing = shallowRef<Favorite>()
const managing = ref(false)
const recentTitle = useTemplateRef('recentTitle')
const { relativeTime, times } = useRecentTime(() => !!props.recent.items?.length)

function edit(item: Favorite) {
  emit('cancel')
  editing.value = item
}

function removeRecent(path: string) {
  if (props.opening === path) emit('cancel')
  props.recent.update({ action: 'remove', path })
}
</script>

<template>
  <main class="home">
    <section class="hero">
      <Coast />
      <div class="hero-body">
        <h1>{{ t('home.browse') }}</h1>
        <DialogTrigger class="primary-button" @click="emit('cancel')">
          <FolderOpen :size="19" />{{ t('files.picker.title') }}
        </DialogTrigger>
        <p v-if="session.state === 'disabled'" class="flex items-center gap-1.5 text-xs">
          <ShieldOff :size="15" />{{ t('auth.passwordDisabled') }}
        </p>
      </div>
    </section>

    <section aria-labelledby="favorites">
      <div class="section-heading">
        <h2 id="favorites"><Star :size="19" />{{ t('favorites.title') }}</h2>
        <span v-if="favorites.saving?.action === 'order'" class="panel-wait text-sm" role="status">
          {{ t('favorites.saving') }}
        </span>
      </div>
      <div v-if="favorites.items || favorites.loadFailed" class="locations">
        <div v-if="favorites.loadFailed" class="folder-error" role="alert">
          {{ t(favorites.items ? 'common.refreshFailed' : 'favorites.loadFailed') }}
          <BusyButton :busy="favorites.loading" :disabled="!!favorites.saving" @click="favorites.load">
            {{ t('common.retry') }}
          </BusyButton>
        </div>
        <ul v-if="favorites.items?.length" class="density-aware">
          <LocationRow v-for="(item, i) in favorites.items" :key="item.path"
                       :path="item.path" :favorite="item" :opening="opening" :failure="failure"
                       @open="emit('open', $event)" @cancel="emit('cancel')">
            <DropdownMenuRoot :modal="false">
              <DropdownMenuTrigger class="toolbar-button" :disabled="!!favorites.saving"
                                   :aria-label="t('common.moreActions')" :title="t('common.moreActions')">
                <Ellipsis :size="20" />
              </DropdownMenuTrigger>
              <DropdownMenuPortal>
                <DropdownMenuContent class="location-menu" align="end" :side-offset="4" :collision-padding="8">
                  <DropdownMenuItem @select="edit(item)"><Pencil :size="16" />{{ t('favorites.edit') }}</DropdownMenuItem>
                  <DropdownMenuItem :disabled="!i" @select="favorites.move(i, -1)">
                    <ArrowUp :size="16" />{{ t('favorites.moveUp') }}
                  </DropdownMenuItem>
                  <DropdownMenuItem :disabled="i === favorites.items.length - 1" @select="favorites.move(i, 1)">
                    <ArrowDown :size="16" />{{ t('favorites.moveDown') }}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenuPortal>
            </DropdownMenuRoot>
            <FavoriteStar :favorites="favorites" :path="item.path" />
          </LocationRow>
        </ul>
        <div v-else-if="!favorites.loadFailed" class="empty">{{ t('favorites.empty') }}</div>
      </div>
      <div v-else class="panel-wait empty"><LoaderCircle :size="20" class="animate-spin" /></div>
    </section>

    <section aria-labelledby="recent" :class="{ 'awaiting-favorites': !favorites.items && !favorites.loadFailed }">
      <div class="section-heading">
        <h2 id="recent" ref="recentTitle" tabindex="-1" :aria-busy="recent.saving">
          <LoaderCircle v-if="recent.saving" :size="20" class="animate-spin" />
          <History v-else :size="20" />
          {{ t('recent.folders.title') }}
        </h2>
        <div class="flex">
          <HistoryActions v-model="managing" :recent="recent" @cancel="opening && emit('cancel')"
                          @cleared="recentTitle?.focus()" />
        </div>
      </div>
      <div v-if="recent.items || recent.loadFailed" class="locations">
        <div v-if="recent.loadFailed" class="folder-error" role="alert">
          {{ t(recent.items ? 'common.refreshFailed' : 'recent.folders.loadFailed') }}
          <BusyButton :busy="recent.loading" @click="recent.load">{{ t('common.retry') }}</BusyButton>
        </div>
        <ul v-if="recent.items?.length" class="density-aware">
          <LocationRow v-for="item in recent.items" :key="item.path"
                       :path="item.path" :opening="opening" :failure="failure"
                       @open="emit('open', $event)" @cancel="emit('cancel')">
            <template #time>
              <time :datetime="new Date(item.openedAt).toISOString()" :title="times.full.format(item.openedAt)">
                {{ relativeTime(item.openedAt) }}
              </time>
            </template>
            <FavoriteStar :favorites="favorites" :path="item.path" />
            <button v-if="managing" class="toolbar-button" :aria-label="t('recent.remove')" :title="t('recent.remove')"
                    :disabled="recent.saving" @click="removeRecent(item.path)">
              <X :size="17" />
            </button>
          </LocationRow>
        </ul>
        <div v-else-if="!recent.loadFailed" class="empty">{{ t('recent.folders.empty') }}</div>
      </div>
      <div v-else class="panel-wait empty"><LoaderCircle :size="20" class="animate-spin" /></div>
    </section>
    <FavoriteEditor v-if="editing" :item="editing" :favorites="favorites" @close="editing = undefined" />
  </main>
</template>

<style scoped>
.home {
  display: grid;
  align-items: start;
  grid-template-columns: minmax(0, 1fr);
  width: min(100% - 32px, 640px);
  margin: clamp(16px, 4dvh, 42px) auto max(32px, env(safe-area-inset-bottom));
  gap: 18px 26px;
}

.hero {
  grid-column: 1 / -1;
  position: relative;
  overflow: hidden;
  border-radius: 18px;
  background: linear-gradient(95deg, #e0f2ff, #c0e7ff);
  color: #103461;
}

html[data-theme="dark"] .hero {
  background: linear-gradient(95deg, #152b52, #234483);
  color: #f1f7ff;
}

.hero .coast {
  position: absolute;
  right: 0;
  bottom: 0;
  height: 100%;
  width: auto;
  max-width: none;
  border-radius: 0;
  mask-image: linear-gradient(to right, transparent, black 35%);
}

.hero-body {
  position: relative;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  flex-direction: column;
  min-height: clamp(148px, 24vw, 212px);
  padding: 18px clamp(20px, 5vw, 56px);
  gap: 16px;
}

.hero h1 {
  font-size: clamp(24px, 4vw, 34px);
}

.hero .primary-button {
  --action-height: 44px;
  --action-gap: 0;
  width: auto;
  padding-inline: 18px;
  font-size: 15px;
  box-shadow: 0 3px 8px #10346126;
}

.section-heading, h2, .location-menu [role="menuitem"] {
  display: flex;
  align-items: center;
  gap: 10px;
}

.section-heading {
  min-height: var(--control-size);
  margin-bottom: 6px;
  justify-content: space-between;
}

h2 {
  font-size: 18px;
  font-weight: 650;
}

h2 svg {
  color: var(--muted);
}

.locations {
  container: locations / inline-size;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 3px 10px -6px #1f406e28;
  background: var(--surface);
}

/* A quick save locks the whole list. Delay dimming until the save indicator appears. */
.locations :deep(.toolbar-button:is(:disabled, [aria-disabled="true"])) {
  transition: opacity 100ms 400ms;
}

.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 84px;
  color: var(--subtle);
  font-size: 14px;
}

:global(.location-menu) {
  z-index: 10;
  min-width: 142px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 6px 24px rgb(10 32 69 / 15%);
}

.location-menu [role="menuitem"] {
  outline: none;
  border-radius: 8px;
  padding-inline: 12px;
  min-height: var(--control-size);
  font-size: 14px;
  cursor: pointer;
}

.location-menu [data-highlighted] {
  background: var(--selected);
}

.location-menu [data-disabled] {
  opacity: .45;
  cursor: default;
}

@media (min-width: 860px) {
  .home {
    width: min(100% - 72px, 1080px);
    grid-template-columns: repeat(2, minmax(0, 1fr));
    row-gap: 26px;
  }
}

@media (max-width: 859px) {
  .awaiting-favorites { display: none; }
}

@media (max-width: 540px) {
  .hero-body { gap: 12px; }
  .hero .coast {
    right: -36px;
    --light-offset: 96px;
    mask-image: linear-gradient(to right, transparent 38%, black 57%);
  }
  .home { margin-top: 16px; gap: 14px; }
}

@media (max-width: 360px) {
  .hero-body { padding-inline: 16px; min-height: 136px; }
  .hero h1 { font-size: 21px; }
  .hero .primary-button { padding-inline: 12px; font-size: 14px; }
}
</style>
