<script setup lang="ts">
import { ChevronDown } from '@lucide/vue'
import { DialogRoot, DialogTrigger, ToastProvider } from 'reka-ui'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SiteHeader from './SiteHeader.vue'
import { session } from './auth/session'
import { useFileBrowser } from './files/browser'
import { displayPath, rootLocation, useDirectoryReader, type Directory } from './files/directory'
import { view } from './files/display'
import DirectoryList from './files/DirectoryList.vue'
import DirectoryPicker from './files/DirectoryPicker.vue'
import FileOptions from './files/FileOptions.vue'
import PathBar from './files/PathBar.vue'
import FavoriteStar from './home/FavoriteStar.vue'
import HomeView from './home/HomeView.vue'
import { useFavorites, useRecentDirectories } from './home/locations'
import { appearance } from './preferences'

const { t } = useI18n()
const choosing = ref(false)
const favorites = useFavorites()
const recent = useRecentDirectories()
const { pending: opening, failure: openFailure, read: openRoot, cancel: cancelOpen } = useDirectoryReader(switchDirectory)
const { directory, branches, cursor, reset, navigate, collapse, moveCursor, reading, cancel } = useFileBrowser()

function loadHome() {
  void favorites.load()
  void recent.load()
}

watch(() => session.state, state => {
  if (state !== 'authenticated' && state !== 'disabled') return
  if (directory.value) void favorites.load()
  else loadHome()
}, { immediate: true })

function switchDirectory(next?: Directory) {
  cancelOpen()
  reset(next)
  choosing.value = false
  if (next) recent.recordOpen(next.root)
  else loadHome()
}
</script>

<template>
  <DialogRoot v-model:open="choosing">
    <SiteHeader>
      <div v-if="directory" class="flex min-w-0 items-center">
        <button class="shrink-0 py-1.5 pr-2" :title="t('home')" :aria-label="t('home')" @click="switchDirectory()">
          <img :src="`/logo.svg#${appearance}`" width="32" height="32" alt="">
        </button>
        <DialogTrigger class="switch-folder" :title="t('switchFolder')">
          <span>{{ displayPath(directory.root.split('/').pop() || '/') }}</span>
          <ChevronDown :size="17" />
        </DialogTrigger>
        <FavoriteStar :favorites="favorites" :path="directory.root" />
      </div>
    </SiteHeader>

    <main v-if="directory" class="browser">
      <PathBar :location="directory" :busy="reading.size > 0" :tree="view === 'tree'" @collapse="collapse('')"
               @navigate="navigate" @cancel="cancel">
        <FileOptions />
      </PathBar>
      <DirectoryList :key="directory.root" :directory="directory" :cursor="cursor" @move-cursor="moveCursor"
                     :reading="reading" :branches="view === 'tree' ? branches : undefined"
                     @navigate="navigate" @collapse="collapse" />
    </main>
    <HomeView v-else :favorites="favorites" :recent="recent" :opening="opening?.target.root" :failure="openFailure"
              @open="openRoot(rootLocation($event), 'open')" @cancel="cancelOpen" />
    <ToastProvider v-if="choosing" disable-swipe :label="t('notifications')">
      <DirectoryPicker :root="directory?.root" @open="switchDirectory" />
    </ToastProvider>
  </DialogRoot>
</template>

<style scoped>
.browser {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  padding-bottom: env(safe-area-inset-bottom);
}

.switch-folder {
  display: flex;
  gap: 10px;
  align-items: center;
  min-width: 0;
  padding: 10px 12px;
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

.switch-folder:hover {
  background: var(--soft);
}

@media (max-width: 420px) {
  .switch-folder {
    gap: 2px;
    padding-inline: 2px;
  }
}

@media (min-width: 760px) and (min-height: 540px) {
  .browser {
    width: min(1080px, 100% - 64px);
    margin: clamp(20px, 4dvh, 48px) auto;
    border: 1px solid var(--border);
    border-radius: 16px;
    box-shadow: var(--shadow);
    overflow: hidden;
  }
}
</style>
