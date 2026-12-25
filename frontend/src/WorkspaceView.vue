<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { DialogRoot, ToastProvider } from 'reka-ui'
import { computed, onScopeDispose, provide, ref, shallowRef, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import SiteHeader from './SiteHeader.vue'
import SiteMenu from './SiteMenu.vue'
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
import PreferencesDialog from './preferences/PreferencesDialog.vue'
import { openRefreshSettingsKey, type SettingsEntry } from './preferences/settings'
import { useAddress, type Arrival } from './router/navigation'
import { tabLimit } from './tabs/panes'
import { clearWorkspace, readWorkspace } from './workspaceStorage'

const { t } = useI18n()
const arrival = shallowRef<Arrival>()
const choosing = ref(false)
const settings = ref<SettingsEntry>()
provide(openRefreshSettingsKey, entry => { settings.value = entry })
const favorites = useFavorites()
const { pending: opening, failure: openFailure, read: openRoot, cancel: cancelOpen } = useDirectoryReader(
  (next, action) => switchDirectory(next, action === 'locate' ? arrival.value : undefined),
)
const directory = shallowRef<Directory>()
const { directories: recent, files } = useHistory(() => directory.value?.root)
const rootName = computed(() => directory.value && displayPath(directory.value.root.split('/').pop() || '/'))
const workspace = useTemplateRef('workspace')

watchPostEffect(() => {
  document.title = pageTitle(workspace.value?.readingTitle ?? rootName.value)
})
onScopeDispose(() => { document.title = pageTitle() })

const saved = shallowRef(readWorkspace())
const writeAddress = useAddress((address, delta) => {
  cancelOpen()
  if (address?.visit && address.root === directory.value?.root && workspace.value?.traverse(address.visit, delta)) return
  if (!address || delta || directory.value || saved.value?.root !== address.root) discardWorkspace()
  directory.value = undefined
  arrival.value = address
  if (address) openRoot(rootLocation(address.root), 'locate')
  else if (delta) loadHome()
})

watch(() => session.state, state => {
  if (state !== 'authenticated' && state !== 'disabled') return
  void favorites.load()
  if (!directory.value && !arrival.value) void recent.load()
}, { immediate: true })

function discardWorkspace() {
  saved.value = undefined
  clearWorkspace()
}

function switchDirectory(next: Directory, entry?: Arrival) {
  cancelOpen()
  choosing.value = false
  if (next.root !== directory.value?.root) {
    if (!entry) discardWorkspace()
    arrival.value = entry
    directory.value = next
  }
  if (!entry?.visit) recent.recordOpen(next.root)
}

function loadHome() {
  void favorites.load()
  void recent.load()
}

function setTabLimit(limit: number) {
  if (workspace.value) workspace.value.setTabLimit(limit)
  else tabLimit.value = limit
}

function home() {
  discardWorkspace()
  cancelOpen()
  arrival.value = undefined
  directory.value = undefined
  writeAddress()
  loadHome()
}
</script>

<template>
  <DialogRoot v-model:open="choosing">
    <SiteHeader :can-go-home="!!(directory || arrival)" @home="home">
      <template #menu><SiteMenu @settings="settings = 'default'" /></template>
      <template v-if="directory">
        <DirectorySwitcher :root="directory.root" :favorites="favorites" :recent="recent"
                           :opening="opening?.target.root" :failure="openFailure" @cancel="cancelOpen"
                           @open="openRoot(rootLocation($event), 'open')" @choose="choosing = true">
          {{ favorites.byPath.get(directory.root)?.name || rootName }}
        </DirectorySwitcher>
        <FavoriteStar :favorites="favorites" :path="directory.root" standalone />
      </template>
    </SiteHeader>

    <FileWorkspace v-if="directory" ref="workspace" :key="directory.root"
                   :initial="directory" :saved="saved" :arrival="arrival" :recent="files" @visit="writeAddress" />
    <main v-else-if="arrival" class="stage">
      <div v-if="opening" class="panel-wait m-auto gap-2" aria-busy="true">
        <LoaderCircle :size="22" class="animate-spin" />
        <button class="toolbar-button" @click="home">{{ t('common.cancel') }}</button>
      </div>
      <div v-else class="panel panel-body">
        <bdi class="block whitespace-pre-wrap wrap-anywhere">{{ displayPath(arrival.root) }}</bdi>
        <p v-if="openFailure" class="mt-2 text-sm text-(--error)" role="alert">
          {{ t('files.error.' + openFailure.error) }}
        </p>
        <div class="mt-5 flex gap-3">
          <button class="secondary-button" @click="home">{{ t('home.title') }}</button>
          <button class="primary-button" @click="openRoot(rootLocation(arrival.root), 'locate')">
            {{ t(session.state === 'expired' ? 'auth.signInAgain' : 'common.retry') }}
          </button>
        </div>
      </div>
    </main>
    <div v-else class="home-scroll">
      <HomeView :favorites="favorites" :recent="recent" :opening="opening?.target.root" :failure="openFailure"
                @open="openRoot(rootLocation($event), 'open')" @cancel="cancelOpen" />
    </div>
    <ToastProvider v-if="choosing" disable-swipe :label="t('notices.title')">
      <DirectoryPicker :root="directory?.root" @open="switchDirectory" />
    </ToastProvider>
  </DialogRoot>
  <PreferencesDialog v-if="settings" :entry="settings" @close="settings = undefined" @tab-limit="setTabLimit" />
</template>
