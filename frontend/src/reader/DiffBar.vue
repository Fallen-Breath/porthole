<script setup lang="ts">
import { FolderGit2, WrapText } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { absolutePath, displayPath } from '../files/directory'
import { scrollHorizontally } from '../scroll'
import ReaderInfo from './ReaderInfo.vue'
import { diffPath, sideMode, sideSource } from './diff'
import { diffWrap, type DiffPage } from './reader'

const props = defineProps<{ page: DiffPage; wide: boolean }>()
const { t } = useI18n()
const diff = computed(() => props.page.content)
const name = computed(() => displayPath(props.page.path.split('/').pop()!))
const directory = computed(() => {
  const full = absolutePath(props.page)
  return displayPath(full.slice(0, full.lastIndexOf('/')) || '/')
})
const folder = computed(() => displayPath(props.page.repositoryPath.split('/').pop() || '/'))
</script>

<template>
  <footer class="tools density-aware">
    <div class="location" @wheel="scrollHorizontally">
      <FolderGit2 :size="16" /><bdi>{{ folder }}</bdi>
      <bdi class="path">{{ diffPath(diff) }}</bdi>
    </div>
    <button v-if="diff.hunks.length" class="toolbar-button" :aria-pressed="diffWrap" :title="t('reader.wrap')"
            :aria-label="t('reader.wrap')" @click="diffWrap = !diffWrap">
      <WrapText :size="18" />
    </button>
    <ReaderInfo :wide="wide" :name="name" :directory="directory">
      <dt>{{ t('git.changes') }}</dt><dd>{{ t('git.' + page.scope) }}</dd>
      <template v-for="side in [diff.old, diff.new]" :key="side.source">
        <dt>{{ t(sideSource(side)) }} <code v-if="side.commit">{{ side.commit.slice(0, 8) }}</code></dt>
        <dd v-if="!side.mode">–</dd>
        <dd v-else>
          <bdi v-if="diff.old.path !== diff.new.path">{{ displayPath(side.path) }}</bdi>
          <code v-if="side.mode === '160000'">{{ side.id?.slice(0, 8) }}</code>
          <span v-else-if="diff.kind === 'text'">{{ t('reader.jump.lines', side.lines) }}</span>
          <span v-if="diff.old.mode !== diff.new.mode || diff.kind !== 'text' || side.mode === '120000'">{{ t(sideMode(side)) }}</span>
        </dd>
      </template>
    </ReaderInfo>
  </footer>
</template>

<style scoped>
.location {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
  overflow: auto;
  scrollbar-width: none;
  white-space: pre;
  padding-inline: 10px;
}
.location svg { flex: none; }
.path { padding-left: 10px; border-left: 1px solid var(--border); color: var(--ink); }
.tools button[aria-pressed="true"] { color: var(--accent); }
dt code { font-size: 13px; }
dd span { display: block; }
</style>
