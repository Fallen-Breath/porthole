<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { computed, nextTick, shallowRef, useTemplateRef, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TextEncoding } from '../api/file'
import type { Repository } from '../api/git'
import { session } from '../auth/session'
import FileActionPanel from '../files/FileActionPanel.vue'
import { absolutePath } from '../files/directory'
import { actionAnchor } from '../files/display'
import type { DiffEntry } from '../git/reviewOrder'
import ReaderBar from '../reader/ReaderBar.vue'
import ReaderLoading from '../reader/ReaderLoading.vue'
import type SourceView from '../reader/SourceView.vue'
import TextTools from '../reader/TextTools.vue'
import UnsupportedView from '../reader/UnsupportedView.vue'
import type { ViewPosition } from '../reader/editor'
import { views } from '../reader/loadViews'
import {
  fileError, pausedChange, readsFull, tabLabel, tabPath, versionLabel, type DiffPage, type Expansion, type ReadingPage,
  type EncodingControl, type ReadingTarget, type SourceChoice,
} from '../reader/reader'
import ScanNotice from '../reader/segments/ScanNotice.vue'
import SegmentInfo from '../reader/segments/SegmentInfo.vue'
import type SegmentView from '../reader/segments/SegmentView.vue'
import FullReadStatus from './FullReadStatus.vue'
import OpenFiles from './OpenFiles.vue'
import TabActions from './TabActions.vue'
import TabBar from './TabBar.vue'
import { diskInfo, setReadError } from './disk'
import type { CloseTabs, ReadingTab, TabGroup } from './tabs'

const props = defineProps<{
  index: number
  target?: ReadingTarget
  root: string
  actualFolder: string
  gitAccess: (page?: ReadingPage) => Repository['access'] | undefined
  group: TabGroup
  otherTabs: ReadingTab[]
  wide: boolean
  current: boolean
  split: boolean
  loading: boolean
  tools: HTMLElement | null
}>()
const emit = defineEmits<{
  activate: []
  select: [tab: ReadingTab]
  close: [tab: ReadingTab, mode: CloseTabs]
  split: [source: ReadingPage]
  locate: [path: string]
  resume: [file: ReadingPage, attempt?: 'allowLongScan']
  refresh: [tab: ReadingTab, action?: 'full' | 'normal']
  cancelRefresh: [tab: ReadingTab]
  retry: [tab: ReadingTab]
  encoding: [choice?: TextEncoding]
  expand: [file: DiffPage, range: Expansion]
  toggleWhitespace: [page: DiffPage]
  review: [page: DiffPage, entry: DiffEntry]
  open: [page: DiffPage, choice: SourceChoice]
  jump: [before: ViewPosition, after: ViewPosition]
}>()
const { t } = useI18n()
const page = computed(() => props.group.active?.source)
const fullPath = computed(() => page.value ? absolutePath({ root: page.value.root ?? props.root, path: page.value.path }) : '')
const access = computed(() => props.gitAccess(page.value))
const refreshing = computed(() => !!props.group.active?.refreshing)
const fullProgress = computed(() => props.group.active?.fullProgress)
const file = computed(() => page.value?.scope ? undefined : page.value)
const content = computed(() => file.value?.content)
const fullStatus = computed(() => fullProgress.value !== undefined ||
  (!refreshing.value && !!file.value?.refreshError && readsFull(file.value.retryRead)))
const readingDisk = computed(() => refreshing.value && content.value && !file.value?.version &&
  (!('bytes' in content.value) || content.value.fullRead))
const encoding = computed<EncodingControl | undefined>(() => {
  const current = file.value
  const info = diskInfo(current)
  if (!current || !info) return
  const content = current.content!
  const parts = 'window' in content ? content.window.parts : 'hadReplacement' in content ? [content] : []
  return {
    name: current.path.split('/').pop()!,
    file: 'encoding' in info ? {
      encoding: info.encoding, bom: info.bom, manual: info.manual,
    } : undefined,
    opensLatest: !('bytes' in content) && current.paused,
    warning: parts.some(p => p.hadReplacement) ? t('reader.encoding.damaged')
      : parts.some(p => p.suspect) ? t('reader.encoding.suspect') : undefined,
    busy: refreshing.value,
    select: choice => emit('encoding', choice),
  }
})
const diff = computed(() => page.value?.scope && page.value.content ? page.value : undefined)
const refreshed = computed(() => !!props.group.active?.refreshConfirmation &&
  !refreshing.value && !file.value?.refreshError && !diff.value?.refreshError)
const refreshError = computed(() => {
  const error = file.value?.refreshError
  if (error && !file.value?.version) {
    return error === 'notFound' ? t('reader.error.notFound') : t('reader.stale', { reason: t(fileError(error)) })
  }
  const reason = diff.value?.refreshError ?? error
  if (!reason || access.value !== 'trusted') return
  if (reason === 'gone') return t(diff.value ? 'git.error.gone' : 'git.error.indexGone')
  if (reason === 'originalUnavailable' || reason === 'tooLarge') return t('git.diff.' + reason)
  // The access warning above the reader always reflects the current permission.
  if (reason === 'untrusted') return t('common.refreshFailed')
  const readFailed = diff.value ? 'git.error.diffFailed' : 'git.error.indexFailed'
  const key = reason === 'readFailed' ? readFailed : 'git.error.' + reason
  return t('reader.stale', { reason: t(key) })
})
const tabBar = useTemplateRef('tabBar')
const reader = useTemplateRef<InstanceType<typeof SourceView> | InstanceType<typeof SegmentView>>('reader')
const comparison = useTemplateRef('comparison')
// Crossing the whole-file limit changes readers without changing the tab.
// Only offer toolbar slots for a reader that matches the incoming content.
const activeReader = computed(() => {
  const data = content.value
  const view = reader.value
  if (!data || 'error' in data || !view || view.tabId !== props.group.active?.id) return
  if (('window' in data) === ('segment' in view)) return view
})
const mode = computed(() => diff.value && comparison.value?.tabId === props.group.active?.id
  ? comparison.value?.mode : activeReader.value?.mode)
defineExpose({
  index: props.index,
  position(id?: symbol) {
    if (reader.value && reader.value.tabId === id) return reader.value.position()
  },
  comparison: () => comparison.value,
})
watchEffect(cleanup => {
  const tab = props.group.active
  const view = activeReader.value
  if (!tab || !view || !('interacting' in view)) return
  tab.interacting = view.interacting
  cleanup(() => { tab.interacting = false })
})

// Crossing the size limit replaces the editor element. Keep keyboard
// focus only when this pane's editor had it before the swap.
const body = useTemplateRef('body')
watch(content, (next, previous) => {
  if (!next || !previous || ('window' in previous) === ('window' in next)) return
  if (reader.value?.tabId !== props.group.active?.id || !body.value?.querySelector('.source-editor :focus')) return
  nextTick(() => {
    if (document.activeElement === document.body) reader.value?.focus()
  })
})

const menu = shallowRef<{ tab: ReadingTab; anchor?: DOMRect }>()

function showMenu(tab: ReadingTab, event: MouseEvent | KeyboardEvent) {
  menu.value = { tab, anchor: actionAnchor(event) }
}

function selectTab(tab: ReadingTab) {
  // Reselecting the current file should reveal its tab even after a manual scroll.
  if (tab === props.group.active) tabBar.value?.showActive()
  emit('select', tab)
}

function closeTab(tab: ReadingTab, mode: CloseTabs = 'one') {
  emit('close', tab, mode)
  if (menu.value && !props.group.tabs.includes(menu.value.tab)) nextTick(() => tabBar.value?.focusActive())
}

function openInOtherPane(tab: ReadingTab) {
  const source = tab.source
  const active = tab === props.group.active
  if (source.scope && !source.content) emit('split', source)
  else if (source.scope) {
    const position = active ? comparison.value?.snapshot() ?? source.position : source.position
    emit('split', { ...source, position })
  } else {
    const position = active ? reader.value?.snapshot() ?? source.position : source.position
    emit('split', { ...source, position })
  }
}

watch(() => props.wide, () => { menu.value = undefined })
watch(() => props.group.tabs, tabs => {
  if (menu.value && !tabs.includes(menu.value.tab)) menu.value = undefined
})
</script>

<template>
  <div class="reading-pane">
    <header class="pane-title density-aware">
      <slot name="start" />
      <div class="pane-files" @pointerdown.left="emit('activate')" @keydown="emit('activate')">
        <template v-if="group.active">
          <OpenFiles v-slot="{ tab, dismiss, close }" :root="actualFolder" :tabs="group.tabs" :active="group.active" :wide="wide"
                     @select="selectTab" @close="closeTab">
            <TabActions :tabs="group.tabs" :tab="tab" :trusted="gitAccess(tab.source) === 'trusted'" vertical @dismiss="dismiss"
                        @split="close(); openInOtherPane($event)" @refresh="emit('refresh', $event)"
                        @pin="group.togglePin" @move="group.move" @close="closeTab" />
          </OpenFiles>
          <TabBar ref="tabBar" :root="actualFolder" :tabs="group.tabs" :other-tabs="otherTabs" :active="group.active"
                  :active-warning="split ? encoding?.warning : undefined" :class="{ inactive: split && !current }" @select="selectTab"
                  @move="group.move" @close="closeTab" @menu="showMenu" />
        </template>
      </div>
      <slot name="end" :open="openInOtherPane" />
    </header>
    <section v-if="page" :key="group.active!.id" ref="body" class="pane-content"
             @pointerdown="emit('activate')" @focusin="emit('activate')">
      <div v-if="file?.version" class="source-version">
        <span class="diff-scope">{{ versionLabel(file.version, t) }}</span>
      </div>
      <div v-if="file?.version && content && access && access !== 'trusted'" class="access" role="status">
        {{ t(access === 'untrusted' ? 'git.error.untrusted' : 'git.error.metadata') }}
      </div>
      <component v-if="diff && views" :is="views.DiffView" ref="comparison" :page="diff" :access="access"
                 :tab-id="group.active!.id" :full-path="fullPath" :refreshing="refreshing"
                 @toggle-whitespace="emit('toggleWhitespace', diff!)"
                 @open="choice => emit('open', diff!, choice)"
                 @expand="range => emit('expand', diff!, range)" />
      <UnsupportedView v-else-if="content && 'error' in content" :location="{ root: page.root ?? root, path: page.path }"
                       :file="content" :target="target" :wide :encoding />
      <component v-else-if="file && content && 'window' in content && views" :is="views.SegmentView" ref="reader"
                 :tab-id="group.active!.id" :location="{ root: file.root ?? root, path: file.path }"
                 :source="file" :file="content" :target :hide-status="refreshing || fullStatus || file.refreshError === 'scanLimitExceeded'"
                 @refresh="emit('refresh', group.active!)"
                 @jump="(before, after) => emit('jump', before, after)" />
      <component v-else-if="file && content && 'text' in content && views" :is="views.SourceView" ref="reader"
                 :tab-id="group.active!.id" :full-path="fullPath" :source="file" :file="content" :target="target"
                 @jump="(before, after) => emit('jump', before, after)" />
      <ReaderLoading v-else-if="loading || page.content" :failed="!!page.content && views === null" />
      <ScanNotice v-else-if="group.active?.loadError === 'reader.segment.scan.open'" class="m-auto"
                  :message="group.active.loadError" @proceed="emit('resume', page, 'allowLongScan')"
                  @cancel="group.active!.loadError = 'reader.segment.stopped'" />
      <div v-else class="folder-error m-auto justify-center text-center">
        <span v-if="group.active?.loadError" role="alert">{{ t(group.active.loadError) }}</span>
        <button @click="emit('resume', page)">
          {{ t(session.state === 'expired' ? 'auth.signInAgain' : 'common.retry') }}
        </button>
      </div>
      <FullReadStatus v-if="file && fullStatus"
                      :progress="fullProgress" :error="file.refreshError" @cancel="emit('cancelRefresh', group.active!)"
                      @retry="emit('retry', group.active!)" @segments="emit('refresh', group.active!, 'normal')"
                      @close="setReadError(file)" />
      <div v-else-if="readingDisk" class="reading-status notice-card" role="status">
        <LoaderCircle class="animate-spin" :size="16" />
        <span>{{ t('reader.segment.open') }}</span>
        <button class="retry" @click="emit('cancelRefresh', group.active!)">{{ t('common.cancel') }}</button>
      </div>
      <ScanNotice v-else-if="file?.refreshError === 'scanLimitExceeded'" message="reader.segment.scan.open" class="scan"
                  @proceed="emit('retry', group.active!)" @cancel="setReadError(file)" />
      <div v-else-if="page.content && refreshError" class="refresh-status" role="status">
        <span>{{ refreshError }}</span>
        <button v-if="page.refreshError !== 'gone'" class="retry" :disabled="refreshing" @click="emit('retry', group.active!)">
          {{ t(diff?.refreshError === 'originalUnavailable' ? 'common.refresh' : 'common.retry') }}
        </button>
      </div>
      <span v-else-if="page.paused" class="sr-only" role="status">{{ t('reader.paused') }} {{ pausedChange(page, t) }}</span>
      <span v-if="encoding?.warning" class="sr-only" role="status">{{ encoding.warning }} {{ t('reader.encoding.reopen') }}</span>

      <Teleport v-if="current && tools" :to="tools">
        <ReaderBar :root="root" :actual-folder="actualFolder" :source="page" :wide="wide" :position="activeReader?.cursor" :mode="mode" :encoding
                   :access="access" :refreshing="refreshing" :refreshed="refreshed" :full-progress
                   @read-full="emit('refresh', group.active!, 'full')" @cancel-full="emit('cancelRefresh', group.active!)"
                   @refresh="emit('refresh', group.active!)" @toggle-pause="page.paused = !page.paused"
                   @locate="emit('locate', $event)" @open="emit('open', diff!, $event)"
                   @split="openInOtherPane(group.active!)">
          <template v-if="diff && views" #default>
            <component :is="views.DiffTools" :page="diff" :reader="comparison" :access="access"
                       @review="entry => emit('review', diff!, entry)" />
          </template>
          <template v-else-if="activeReader" #default="{ filename }">
            <TextTools :wide="wide" :reader="activeReader" :name="filename" :encoding />
          </template>
          <template v-if="activeReader" #info="{ close }">
            <template v-if="!encoding">
              <dt>{{ t('reader.info.encoding') }}</dt><dd>{{ activeReader.encoding }}</dd>
            </template>
            <SegmentInfo v-if="'segment' in activeReader" :reader="activeReader" @close="close" />
            <template v-else>
              <dt>{{ t('reader.info.lineEnding') }}</dt><dd>{{ activeReader.lineEnding || t('reader.info.noLineEnding') }}</dd>
              <dt>{{ t('reader.info.lineCount') }}</dt><dd>{{ activeReader.lineCount }}</dd>
            </template>
          </template>
        </ReaderBar>
      </Teleport>
    </section>
    <FileActionPanel v-if="menu" :name="tabPath(menu.tab.source, actualFolder)" :label="tabLabel(menu.tab.source, t)"
                     :anchor="menu.anchor" @close="menu = undefined">
      <TabActions :tabs="group.tabs" :tab="menu.tab" :trusted="gitAccess(menu.tab.source) === 'trusted'"
                  @dismiss="menu = undefined" @split="openInOtherPane"
                  @refresh="emit('refresh', $event)"
                  @pin="group.togglePin" @move="group.move" @close="closeTab" />
    </FileActionPanel>
  </div>
</template>

<style scoped>
.reading-pane {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  container: pane / inline-size;
}

/* Once only the active tab fits, keep the full title width for the file name. */
@container pane (width < 440px) {
  .pane-title :deep(.diff-scope) { display: none; }
}
@container pane (width >= 440px) {
  .pane-content :deep(.diff-scope), .source-version { display: none; }
}

.source-version {
  padding: 5px 14px;
  background: var(--page);
  border-bottom: 1px solid var(--border);
}

.access {
  padding: 5px 14px;
  font-size: 13px;
  color: var(--warning);
}

.refresh-status {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 29px;
  padding-inline: 14px;
  border-top: 1px solid var(--border);
  font-size: 13px;
  color: var(--warning);
}

.scan, .reading-status {
  position: absolute;
  bottom: 12px;
  inset-inline: 12px;
  margin: auto;
}
.reading-status {
  width: fit-content;
  animation: appear .15s step-end;
}
@keyframes appear { from { visibility: hidden; } }

.pane-content {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.pane-title, .pane-files {
  display: flex;
  align-items: center;
}

.pane-title {
  flex: 0 0 var(--workspace-bar-height);
  padding-inline: 4px;
  border-bottom: 1px solid var(--border);
  background: var(--page);
}

.pane-files {
  min-width: 0;
  flex: 1;
  align-self: stretch;
}
</style>
