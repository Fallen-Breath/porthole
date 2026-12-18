<script setup lang="ts">
import { ArrowLeft, ArrowRight, LoaderCircle } from '@lucide/vue'
import { DialogRoot, ToastProvider } from 'reka-ui'
import { computed, onScopeDispose, ref, shallowRef, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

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
import { useAddress, type Arrival } from './router/navigation'
import { clearWorkspace, readWorkspace } from './workspaceStorage'

const { t } = useI18n()
const router = useRouter()
const arrival = shallowRef<Arrival>()
const choosing = ref(false)
const favorites = useFavorites()
const { pending: opening, failure: openFailure, read: openRoot, cancel: cancelOpen } = useDirectoryReader(
  (next, action) => switchDirectory(next, action === 'locate' ? arrival.value : undefined),
)
const directory = shallowRef<Directory>()
const { directories: recent, files } = useHistory(() => directory.value?.root)
const rootName = computed(() => directory.value && displayPath(directory.value.root.split('/').pop() || '/'))
const workspace = useTemplateRef('workspace')

watchPostEffect(() => {
  document.title = pageTitle(workspace.value?.visibleFileName ?? rootName.value)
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
    <SiteHeader>
      <div v-if="directory" class="flex min-w-0 items-center">
        <button class="home-button shrink-0 min-h-(--control-size) pr-2"
                :title="t('home.title')" :aria-label="t('home.title')" @click="home">
          <img :src="`/logo.svg#${appearance}`" width="32" height="32" alt="">
        </button>
        <DirectorySwitcher :root="directory.root" :favorites="favorites" :recent="recent"
                           :opening="opening?.target.root" :failure="openFailure" @cancel="cancelOpen"
                           @open="openRoot(rootLocation($event), 'open')" @choose="choosing = true">
          {{ favorites.byPath.get(directory.root)?.name || rootName }}
        </DirectorySwitcher>
        <FavoriteStar :favorites="favorites" :path="directory.root" />
        <nav v-if="workspace?.wide" class="ml-3 flex shrink-0">
          <button class="toolbar-button" :aria-label="t('common.back')" :title="t('common.back')"
                  :disabled="!workspace.canBack" @click="router.back()"><ArrowLeft :size="19" /></button>
          <button class="toolbar-button" :aria-label="t('common.forward')" :title="t('common.forward')"
                  :disabled="!workspace.canForward" @click="router.forward()"><ArrowRight :size="19" /></button>
        </nav>
      </div>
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
    <HomeView v-else :favorites="favorites" :recent="recent" :opening="opening?.target.root" :failure="openFailure"
              @open="openRoot(rootLocation($event), 'open')" @cancel="cancelOpen" />
    <ToastProvider v-if="choosing" disable-swipe :label="t('notices.title')">
      <DirectoryPicker :root="directory?.root" @open="switchDirectory" />
    </ToastProvider>
  </DialogRoot>
</template>
