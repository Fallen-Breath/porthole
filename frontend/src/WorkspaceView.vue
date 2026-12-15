<script setup lang="ts">
import { ChevronDown } from '@lucide/vue'
import { DialogRoot, DialogTrigger } from 'reka-ui'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import SiteHeader from './SiteHeader.vue'
import { displayPath, useDirectory, type Directory } from './files/directory'
import DirectoryList from './files/DirectoryList.vue'
import DirectoryPicker from './files/DirectoryPicker.vue'
import PathBar from './files/PathBar.vue'
import HomeView from './home/HomeView.vue'
import { appearance } from './preferences'

const { t } = useI18n()
const choosing = ref(false)
const { directory, pending, failure, read, cancel, retry } = useDirectory()

function switchDirectory(next?: Directory) {
  cancel()
  directory.value = next
  choosing.value = false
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
      </div>
    </SiteHeader>

    <main v-if="directory" class="browser">
      <PathBar :location="directory" :busy="!!pending" @navigate="read" @cancel="cancel" />
      <DirectoryList :directory="directory" :pending="pending?.target" :failure="failure"
                     @navigate="read" @retry="retry" />
    </main>
    <HomeView v-else />
    <DirectoryPicker v-if="choosing" :root="directory?.root ?? '/'" @open="switchDirectory" />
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
