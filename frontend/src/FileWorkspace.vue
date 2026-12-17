<script setup lang="ts">
import { ArrowLeft, BookOpen, Ellipsis, Files, History, LoaderCircle, PanelLeft, X } from '@lucide/vue'
import {
  PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger, SplitterGroup, SplitterPanel, SplitterResizeHandle,
} from 'reka-ui'
import { computed, defineAsyncComponent, h, nextTick, ref, shallowRef, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import HistoryActions from './HistoryActions.vue'
import type { DirectoryEntry } from './api/directory'
import { session } from './auth/session'
import DirectoryList from './files/DirectoryList.vue'
import FileActionPanel from './files/FileActionPanel.vue'
import FileActions from './files/FileActions.vue'
import FileOptions from './files/FileOptions.vue'
import PathBar from './files/PathBar.vue'
import RefreshFailure from './files/RefreshFailure.vue'
import { useFileBrowser } from './files/browser'
import { displayPath, type Directory, type DirectoryAction, type Location } from './files/directory'
import { actionAnchor, view } from './files/display'
import type { RecentFiles as FileHistory } from './history'
import RecentFiles from './reader/RecentFiles.vue'
import { useFileOpening } from './reader/reader'
import OpenFiles from './tabs/OpenFiles.vue'
import TabActions from './tabs/TabActions.vue'
import TabBar from './tabs/TabBar.vue'
import { showTabBar, useTabs, type CloseTabs, type ReadingTab } from './tabs/tabs'

// Start loading the reader while the user browses the directory.
const sourceViewModule = import('./reader/SourceView.vue')
const SourceView = defineAsyncComponent({
  loader: () => sourceViewModule,
  loadingComponent: () => h(LoaderCircle, {
    class: 'm-auto animate-spin text-(--muted)',
    size: 20,
  }),
})

const props = defineProps<{ initial: Directory; recent: FileHistory }>()
const { t } = useI18n()
const root = props.initial.root
const {
  directory, branches, cursor, navigate, collapse, moveCursor, selectFile, reading, cancel, retryRefresh, locate, revealedPath,
} = useFileBrowser(props.initial)
const rootRefreshError = computed(() => branches.get('')?.refreshError)
const browser = useTemplateRef('browser')
const panel = useTemplateRef('panel')
const list = useTemplateRef('list')
const page = ref<'files' | 'source' | 'recent'>('files')
const recentPopover = ref(false)
const managing = ref(false)
const width = ref(window.innerWidth)
const wide = computed(() => width.value >= 840)
const defaultSidebarWidth = computed(() => Math.min(360, Math.max(320, width.value * 0.3)))
// Reka rounds flex-grow to three significant digits, making fixed widths jitter on resize.
const panelWidth = computed(() => panel.value?.getSize() ?? defaultSidebarWidth.value)
let sidebarWidth: number | undefined

const { tabs, active, find, show, activate, move, togglePin, close, setLimit } = useTabs()
const source = computed(() => active.value?.source)
const tabBar = useTemplateRef('tabBar')
const menu = shallowRef<{ tab: ReadingTab; anchor?: DOMRect }>()
let fromRecent = false
const { pending, recentFailure, unsupported, open, cancel: cancelFile, cancelRecent } = useFileOpening(
  root,
  path => find(path)?.source,
  (file, recent) => {
    show(file)
    fromRecent = recent
    if (recent) recentPopover.value = false
    page.value = 'source'
    props.recent.recordOpen(file.path)
  },
)
const recentVisible = computed(() => wide.value ? recentPopover.value : page.value === 'recent')
const recentList = computed(() => ({
  visible: recentVisible.value,
  current: source.value?.path,
  recent: props.recent,
  managing: managing.value,
  pending: pending.value?.fromRecent ? pending.value.path : undefined,
  failure: recentFailure.value,
}))
const readingVisible = computed(() => wide.value || page.value === 'source')
const visibleFileName = computed(() => readingVisible.value && source.value
  ? displayPath(source.value.path.split('/').pop()!) : undefined)
defineExpose({ visibleFileName })

// A smaller window can temporarily constrain the sidebar. Only user resizing changes the preferred width.
function rememberSidebarWidth() {
  if (panel.value?.isExpanded) sidebarWidth = panel.value.getSize()
}

function restoreSidebarWidth() {
  panel.value?.resize(sidebarWidth ?? defaultSidebarWidth.value)
}

function toggleSidebar() {
  if (panel.value?.isCollapsed) restoreSidebarWidth()
  else panel.value?.collapse()
}

watchPostEffect(onCleanup => {
  const resize = new ResizeObserver(([entry]) => {
    const nextWidth = entry!.contentRect.width
    if (width.value === nextWidth) return
    width.value = nextWidth
    if (wide.value && panel.value?.isExpanded) restoreSidebarWidth()
  })
  resize.observe(browser.value!)
  onCleanup(() => resize.disconnect())
})

watch(wide, () => {
  recentPopover.value = false
  menu.value = undefined
  page.value = source.value ? 'source' : 'files'
})

watch(() => recentVisible.value && session.state !== 'expired',
  visible => { if (visible) void props.recent.load() }, { immediate: true })
watch(recentVisible, visible => {
  if (visible) return
  managing.value = false
  cancelRecent()
})

function files(revealSelection = false) {
  if (!wide.value) cancelFile()
  page.value = 'files'
  if (wide.value && panel.value?.isCollapsed) restoreSidebarWidth()
  nextTick(() => list.value?.focus(revealSelection))
}

function browse(target: Location, action?: DirectoryAction) {
  if (!wide.value && action !== 'refresh') cancelFile()
  navigate(target, action)
}

function fold(path: string) {
  if (!wide.value) cancelFile()
  collapse(path)
}

function back() {
  if (page.value === 'source' && fromRecent) page.value = 'recent'
  else files()
}

function locateSource() {
  locate(source.value!.path)
  files(true)
}

function read() {
  if (page.value !== 'files') return
  fromRecent = false
  page.value = source.value ? 'source' : 'recent'
}

function openFile(path: string, item: DirectoryEntry) {
  selectFile(path)
  open({ path, item, fromRecent: false })
}

function openRecent(path: string) {
  open({ path, fromRecent: true })
}

function selectTab(tab: ReadingTab) {
  cancelFile()
  if (tab !== active.value) activate(tab)
}

function closeTab(tab: ReadingTab, mode: CloseTabs = 'one') {
  if (mode !== 'one' || pending.value?.path === tab.source.path) cancelFile()
  close(tab, mode)
  if (!wide.value && !active.value) back()
  else if (menu.value && !tabs.value.includes(menu.value.tab)) nextTick(() => tabBar.value?.focusActive())
}

function showMenu(tab: ReadingTab, event: MouseEvent | KeyboardEvent) {
  menu.value = { tab, anchor: actionAnchor(event) }
}
</script>

<template>
  <main ref="browser" class="browser" :class="{ narrow: !wide, reading: page !== 'files' }">
    <SplitterGroup direction="horizontal" class="panes">
      <SplitterPanel ref="panel" class="explorer" collapsible :collapsed-size="0"
                     size-unit="px" :min-size="300" :default-size="defaultSidebarWidth"
                     :style="{ flex: `0 0 ${panelWidth}px` }">
        <PathBar :location="directory" :busy="reading.size > 0" :tree="view === 'tree'" @collapse="fold('')"
                 @navigate="browse" @cancel="cancel">
          <RefreshFailure v-if="view === 'tree' && rootRefreshError" :error="rootRefreshError" root
                          @retry="retryRefresh('')" />
          <FileOptions />
        </PathBar>
        <DirectoryList ref="list" :directory="directory" :cursor="cursor" @move-cursor="moveCursor"
                       :revealed-path="revealedPath" :opening="pending?.fromRecent ? undefined : pending?.path"
                       :reading="reading" :branches="view === 'tree' ? branches : undefined"
                       @navigate="browse" @collapse="fold" @retry-refresh="retryRefresh" @open="openFile" />
      </SplitterPanel>
      <SplitterResizeHandle class="grip" :disabled="!wide" :aria-label="t('resizeFiles')"
                            @dragging="!$event && rememberSidebarWidth()" @keyup.left.right.end="rememberSidebarWidth"
                            @keydown.enter.capture.prevent="toggleSidebar" />
      <SplitterPanel class="reader" :min-size="44">
        <header class="reader-top">
          <button v-if="wide" class="toolbar-button" :aria-label="t('toggleFiles')" :title="t('toggleFiles')"
                  @click="toggleSidebar">
            <PanelLeft :size="18" />
          </button>
          <button v-else class="toolbar-button" :aria-label="t('back')" @click="back">
            <ArrowLeft :size="19" />
          </button>
          <template v-if="page === 'recent'">
            <h2>{{ t('recentFiles') }}</h2>
            <HistoryActions v-model="managing" :recent="recent" @cancel="pending && cancelFile()" />
            <button v-if="source" class="toolbar-button" :title="t('resumeReading')" :aria-label="t('resumeReading')"
                    @click="page = 'source'">
              <BookOpen :size="19" />
            </button>
          </template>
          <template v-else>
            <OpenFiles v-if="active" v-slot="{ tab, dismiss }" :tabs="tabs" :active="active" :wide="wide"
                       @select="selectTab" @limit="setLimit" @menu="showMenu">
              <TabActions :tabs="tabs" :tab="tab" vertical @dismiss="dismiss"
                          @pin="togglePin" @move="move" @close="closeTab" />
            </OpenFiles>
            <button v-if="wide && active" class="toolbar-button ml-auto" :aria-label="t('tabActions')" :title="t('tabActions')"
                    @click="showMenu(active, $event)">
              <Ellipsis :size="19" />
            </button>
            <PopoverRoot v-if="wide" v-model:open="recentPopover">
              <PopoverTrigger class="toolbar-button" :class="{ 'ml-auto': !active }"
                              :title="t('recentFiles')" :aria-label="t('recentFiles')">
                <History :size="18" />
              </PopoverTrigger>
              <PopoverPortal>
                <PopoverContent class="workspace-popover recent-popover" align="end" :side-offset="4" :collision-padding="8"
                                :aria-label="t('recentFiles')">
                  <header class="reader-top density-aware">
                    <h2>{{ t('recentFiles') }}</h2>
                    <HistoryActions v-model="managing" :recent="recent" @cancel="pending?.fromRecent && cancelRecent()" />
                  </header>
                  <RecentFiles v-bind="recentList" @open="openRecent" @cancel="cancelRecent" />
                </PopoverContent>
              </PopoverPortal>
            </PopoverRoot>
            <button v-else class="toolbar-button ml-auto" :title="t('recentFiles')" :aria-label="t('recentFiles')" @click="page = 'recent'">
              <History :size="18" />
            </button>
          </template>
        </header>

        <RecentFiles v-if="!wide" v-bind="recentList" @open="openRecent" @cancel="cancelRecent" />
        <TabBar v-if="wide && active && showTabBar" ref="tabBar" :tabs="tabs" :active="active"
                @select="selectTab" @move="move" @close="closeTab" @menu="showMenu" />
        <SourceView v-if="source && readingVisible" :key="source.path + ':' + source.version"
                    :root="root" :source="source" @locate="locateSource" />
      </SplitterPanel>
    </SplitterGroup>

    <div v-if="pending && !pending.fromRecent" class="opening" role="status">
      <LoaderCircle class="shrink-0 animate-spin" :size="16" />
      <bdi>{{ displayPath(pending.path) }}</bdi>
      <button class="toolbar-button" :aria-label="t('stopLoading')" @click="cancelFile"><X :size="17" /></button>
    </div>
    <nav v-if="!wide" class="pages">
      <button :aria-current="page === 'files' ? 'page' : undefined" @click="files()">
        <Files :size="19" />{{ t('files') }}
      </button>
      <button :aria-current="page !== 'files' ? 'page' : undefined" @click="read">
        <BookOpen :size="19" />{{ t('reading') }}
      </button>
    </nav>
    <FileActions v-if="unsupported" :location="{ root, path: unsupported.path }" :item="unsupported.item"
                 :message="unsupported.message" :size="unsupported.size" @close="cancelFile" />
    <FileActionPanel v-if="menu && tabs.includes(menu.tab)" :name="menu.tab.source.path" :anchor="menu.anchor"
                     @close="menu = undefined">
      <TabActions :tabs="tabs" :tab="menu.tab" @dismiss="menu = undefined"
                  @pin="togglePin" @move="move" @close="closeTab" />
    </FileActionPanel>
  </main>
</template>

<style scoped>
.browser {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  background: var(--surface);
  padding-bottom: env(safe-area-inset-bottom);
}

.panes {
  position: relative;
  flex: 1;
  min-height: 0;
}

.explorer, .reader {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.browser:not(.narrow) .explorer[data-state="collapsed"] {
  visibility: hidden;
}

.grip {
  width: 5px;
  margin-right: -5px;
  z-index: 1;
  background: linear-gradient(to right, var(--border) 1px, transparent 1px);
}

.grip:hover, .grip:focus-visible, .grip[data-state="drag"] {
  background: var(--accent);
}

.explorer > .path-bar, .reader-top {
  min-height: 51px;
}

.reader-top {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-inline: 4px;
  border-bottom: 1px solid var(--border);
}

h2 {
  min-width: 0;
  flex: 1;
  font-size: 15px;
  font-weight: 630;
  line-height: 1.25;
}

.reader-top h2 {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.reader-top .toolbar-button[data-state="open"] {
  color: var(--accent);
  background: var(--soft);
}

@media (max-width: 360px) {
  .reader-top { gap: 0; }
  .reader-top h2 { font-size: 14px; }
}

.recent-popover .reader-top {
  padding: 0 0 4px 9px;
  min-height: calc(var(--control-size) + 4px);
}

.recent-popover h2 {
  font-size: 14px;
}

.opening bdi {
  display: block;
  white-space: pre;
  overflow-x: auto;
  scrollbar-width: none;
}

.opening {
  position: absolute;
  bottom: 54px;
  display: flex;
  align-items: center;
  gap: 10px;
  align-self: center;
  max-width: min(440px, 92%);
  padding-left: 16px;
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
  background: var(--surface);
  font-size: 14px;
  animation: show-wait 60ms 120ms backwards;
}

.pages {
  display: flex;
  border-top: 1px solid var(--border);
}

.pages button {
  flex: 1;
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  min-height: calc(var(--control-size) + 2px);
  color: var(--muted);
  font-size: 14px;
  font-weight: 550;
}

.pages [aria-current] {
  color: var(--accent);
  background: var(--soft);
}

.narrow .grip {
  display: none;
}

.narrow .explorer, .narrow .reader {
  position: absolute;
  inset: 0;
}

.narrow.reading .explorer, .narrow:not(.reading) .reader {
  visibility: hidden;
}
</style>
