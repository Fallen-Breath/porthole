<script setup lang="ts">
import { DialogRoot, ToastProvider } from 'reka-ui'
import { computed, onScopeDispose, ref, shallowRef, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import SiteHeader from './SiteHeader.vue'
import { session } from './auth/session'
import FileWorkspace from './FileWorkspace.vue'
import { displayPath, rootLocation, type Directory } from './files/directory'
import DirectoryPicker from './files/DirectoryPicker.vue'
import { useDirectoryReader } from './files/directoryRequests'
import DirectorySwitcher from './home/DirectorySwitcher.vue'
import FavoriteStar from './home/FavoriteStar.vue'
import HomeView from './home/HomeView.vue'
import { useHistory } from './history'
import { useFavorites } from './home/locations'
import { pageTitle } from './instance'
import { appearance } from './preferences'

const { t } = useI18n()
const choosing = ref(false)
const favorites = useFavorites()
const { pending: opening, failure: openFailure, read: openRoot, cancel: cancelOpen } = useDirectoryReader(switchDirectory)
const directory = shallowRef<Directory>()
const { directories: recent, files } = useHistory(() => directory.value?.root)
const rootName = computed(() => directory.value && displayPath(directory.value.root.split('/').pop() || '/'))
const workspace = useTemplateRef('workspace')

watchPostEffect(() => {
  document.title = pageTitle(workspace.value?.visibleFileName ?? rootName.value)
})
onScopeDispose(() => { document.title = pageTitle() })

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
  choosing.value = false
  if (next?.root !== directory.value?.root) directory.value = next
  if (next) recent.recordOpen(next.root)
  else loadHome()
}
</script>

<template>
  <DialogRoot v-model:open="choosing">
    <SiteHeader>
      <div v-if="directory" class="flex min-w-0 items-center">
        <button class="shrink-0 min-h-(--control-size) pr-2" :title="t('home')" :aria-label="t('home')" @click="switchDirectory()">
          <img :src="`/logo.svg#${appearance}`" width="32" height="32" alt="">
        </button>
        <DirectorySwitcher :root="directory.root" :favorites="favorites" :recent="recent"
                           :opening="opening?.target.root" :failure="openFailure" @cancel="cancelOpen"
                           @open="openRoot(rootLocation($event), 'open')" @choose="choosing = true">
          {{ favorites.byPath.get(directory.root)?.name || rootName }}
        </DirectorySwitcher>
        <FavoriteStar :favorites="favorites" :path="directory.root" />
      </div>
    </SiteHeader>

    <FileWorkspace v-if="directory" ref="workspace" :key="directory.root" :initial="directory" :recent="files" />
    <HomeView v-else :favorites="favorites" :recent="recent" :opening="opening?.target.root" :failure="openFailure"
              @open="openRoot(rootLocation($event), 'open')" @cancel="cancelOpen" />
    <ToastProvider v-if="choosing" disable-swipe :label="t('notifications')">
      <DirectoryPicker :root="directory?.root" @open="switchDirectory" />
    </ToastProvider>
  </DialogRoot>
</template>
