<script setup lang="ts">
import { Check, Ellipsis, LocateFixed, RefreshCw } from '@lucide/vue'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import RefreshMenu from '../RefreshMenu.vue'
import type { Repository } from '../api/git'
import FileActions from '../files/FileActions.vue'
import { absolutePath, displayPath, relativePath } from '../files/directory'
import { actionAnchor, formatSize, modifiedDate } from '../files/display'
import { diffLink } from '../router/links'
import { isWatching } from '../updates'
import DiffSources from './DiffSources.vue'
import ReaderInfo from './ReaderInfo.vue'
import type { LanguageMode } from './syntax'
import {
  canPause, canRefresh, changeLabel, fileVersion, hasPausedChange, refreshKind, refreshLabel, sideMode, sideSource, tabLabel, versionLabel,
  type EncodingControl, type ReadingPage, type SourceChoice,
} from './reader'

const props = defineProps<{
  root: string
  actualFolder: string
  wide: boolean
  source: ReadingPage
  mode?: LanguageMode
  encoding?: EncodingControl
  access?: Repository['access']
  position?: { line: number; column: number }
  refreshing: boolean
  fullProgress?: number | null
  refreshed: boolean
}>()
const emit = defineEmits<{
  locate: [path: string]
  split: []
  refresh: []
  readFull: []
  cancelFull: []
  togglePause: []
  open: [choice: SourceChoice]
}>()
const { t } = useI18n()
const actions = shallowRef<{ anchor?: DOMRect }>()
const location = { root: props.source.root ?? props.root, path: props.source.path }
const path = absolutePath(location)
const separator = path.lastIndexOf('/')
const name = displayPath(path.slice(separator + 1))
const directory = displayPath(path.slice(0, separator) || '/')
const file = computed(() => props.source.scope ? undefined : props.source)
const metadata = computed(() => {
  const version = fileVersion(file.value)
  if (!version) return
  return { size: version.size, modified: 'modified' in version ? version.modified : undefined }
})
const diff = computed(() => props.source.scope ? props.source.content : undefined)
const version = computed(() => {
  const page = props.source
  if (page.scope) return { label: tabLabel(page, t), diffLink: diffLink(props.root, page) }
  if (page.version) return { label: tabLabel(page, t) }
})
const treePath = computed(() => props.source.root ? relativePath(props.actualFolder, path) : props.source.path)
const canLocate = computed(() => {
  const side = diff.value?.new
  // A deletion in the index can leave the working file in place.
  if (side?.source === 'worktree' && !side.mode) return false
  return !!treePath.value && side?.mode !== '160000'
})
const actionLocation = computed(() => (diff.value || file.value?.version) && treePath.value
  ? { root: props.actualFolder, path: treePath.value } : location)
</script>

<template>
  <footer class="tools density-aware" :class="{ comparison: diff }">
    <slot :filename="name" />
    <span v-if="$slots.default" class="separator" aria-hidden="true" />
    <PopoverRoot v-if="canRefresh(source)" :key="String(wide)">
      <PopoverTrigger class="toolbar-button refresh" :title="t('workspace.refreshOptions')"
                      :aria-label="t('workspace.refreshOptions')" :aria-busy="refreshing">
        <Check v-if="refreshed" class="text-(--accent)" :size="17" />
        <RefreshCw v-else :class="{ 'animate-spin': refreshing }" :size="17" />
      </PopoverTrigger>
      <RefreshMenu :kind="refreshKind(source)" :label="t(refreshLabel(source))"
                   :busy="refreshing" :disabled="!!version && access !== 'trusted'"
                   :watching="version ? undefined : !source.paused && isWatching({ kind: 'file', ...location })"
                   :paused="canPause(source) ? !!source.paused : undefined"
                   :change-label="source.paused ? t(changeLabel(source)) : undefined" :changed="hasPausedChange(source)"
                   :updated="source.content ? source.updated : undefined"
                   :segmented-file-size="file?.content && 'window' in file.content ? file.content.version.size : undefined"
                   :full-progress @read-full="emit('readFull')" @cancel-full="emit('cancelFull')"
                   @refresh="emit('refresh')" @toggle-pause="emit('togglePause')" />
    </PopoverRoot>
    <button v-else class="toolbar-button refresh" :title="t(refreshLabel(source))" :aria-label="t(refreshLabel(source))" disabled>
      <RefreshCw :size="17" />
    </button>
    <ReaderInfo :wide="wide" :mode="mode" :encoding :name="name" :directory="directory" :disabled="!source.content">
      <template v-if="diff">
        <dt>{{ t('git.changes') }}</dt><dd>{{ t('git.' + source.scope) }}</dd>
        <template v-for="side in [diff.old, diff.new]" :key="side.source">
          <dt>{{ t(sideSource(side)) }} <code v-if="side.source === 'head' && side.commit">{{ side.commit.slice(0, 8) }}</code></dt>
          <dd v-if="!side.mode">–</dd>
          <dd v-else>
            <bdi v-if="diff.old.path !== diff.new.path">{{ displayPath(side.path) }}</bdi>
            <code v-if="side.mode === '160000'">{{ side.id?.slice(0, 8) }}</code>
            <span v-else-if="diff.kind === 'text'">{{ t('reader.jump.lines', side.lines) }}</span>
            <span v-if="diff.old.mode !== diff.new.mode || diff.kind !== 'text' || side.mode === '120000'">{{ t(sideMode(side)) }}</span>
          </dd>
        </template>
      </template>
      <template v-else-if="file && metadata">
        <template v-if="file.version">
          <dt>{{ t('git.diff.version') }}</dt><dd>{{ versionLabel(file.version, t) }}</dd>
        </template>
        <dt>{{ t('files.fields.size') }}</dt><dd>{{ formatSize(metadata.size) }}</dd>
        <template v-if="metadata.modified !== undefined">
          <dt>{{ t('files.fields.modified') }}</dt><dd>{{ modifiedDate.format(metadata.modified) }}</dd>
        </template>
      </template>
      <template v-if="$slots.info" #info="{ close }"><slot name="info" :close /></template>
    </ReaderInfo>
    <button class="toolbar-button" :disabled="!canLocate" :title="t('files.locate')" :aria-label="t('files.locate')"
            @click="emit('locate', treePath!)">
      <LocateFixed :size="18" />
    </button>
    <button class="toolbar-button" aria-haspopup="dialog"
            :title="t('common.moreActions')" :aria-label="t('common.moreActions')"
            @click="actions = { anchor: actionAnchor($event) }">
      <Ellipsis :size="19" />
    </button>
  </footer>

  <FileActions v-if="actions" :location="actionLocation" :version="version" :item="file?.item"
               :encoding="encoding?.file?.manual ? encoding.file.encoding : undefined"
               :bytes="file?.content && 'bytes' in file.content ? file.content.bytes : undefined"
               :size="source.paused || file?.changed || file?.refreshError ? undefined : metadata?.size"
               :paused="source.paused" can-split :position="position"
               :anchor="actions.anchor" @close="actions = undefined" @split="emit('split')">
    <DiffSources v-if="diff && access === 'trusted'" :diff="diff" @open="actions = undefined; emit('open', $event)" />
  </FileActions>
</template>

<style scoped>
.tools {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  border-top: 1px solid var(--border);
  padding-inline: 4px;
  font-size: 13px;
  color: var(--muted);
}

.tools :deep(button[data-state="open"]) {
  background: var(--soft);
  color: var(--accent);
}

.separator {
  height: 18px;
  border-left: 1px solid var(--border);
  margin-inline: 4px;
}

@container (width < 540px) {
  .comparison :deep(.toolbar-button) {
    min-width: 0;
    width: var(--control-size);
    padding-inline: 3px;
  }
}

dt code { font-size: 13px; }
dd span { display: block; }
</style>
