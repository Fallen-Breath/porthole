<script setup lang="ts">
import { FolderOpen } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { fileIcon } from '../files/display'
import { changeView } from '.'
import CheckSetting from './CheckSetting.vue'
import ListPreview from './ListPreview.vue'
import ListViewSetting from './ListViewSetting.vue'
import { settings } from './settings'

const { t } = useI18n()
const changes = [
  { name: 'handler.go', mark: 'M' },
  { name: 'handler_test.go', mark: 'A' },
  { name: 'server.go', mark: 'M' },
]
</script>

<template>
  <ListViewSetting :item="settings.changes.view" />
  <ListPreview>
    <li v-if="changeView === 'tree'"><FolderOpen :size="16" />src</li>
    <li v-for="file in changes" :key="file.name" :class="{ 'ml-5': changeView === 'tree' }">
      <component :is="fileIcon(file.name)" :size="16" />
      <span><span v-if="changeView === 'list'" class="text-(--muted)">src/</span>{{ file.name }}</span>
      <span class="git-mark ml-auto" :data-kind="file.mark" role="img" :aria-label="t('git.kind.' + file.mark)">
        {{ file.mark }}
      </span>
    </li>
  </ListPreview>
  <CheckSetting :item="settings.changes.ignoreWhitespace" />
</template>
