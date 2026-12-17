<script setup lang="ts">
import { ArrowLeft, BookOpen, Files, History, LoaderCircle, PanelLeft, X } from '@lucide/vue'
import {
  PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger, SplitterGroup, SplitterPanel, SplitterResizeHandle,
} from 'reka-ui'
import { computed, nextTick, ref, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import HistoryActions from './HistoryActions.vue'
import type { DirectoryEntry } from './api/directory'
import { session } from './auth/session'
import DirectoryList from './files/DirectoryList.vue'
import FileActions from './files/FileActions.vue'
import FileOptions from './files/FileOptions.vue'
import PathBar from './files/PathBar.vue'
import RefreshFailure from './files/RefreshFailure.vue'
import { useFileBrowser } from './files/browser'
import { displayPath, type Directory, type DirectoryAction, type Location } from './files/directory'
import { view } from './files/display'
import type { RecentFiles as FileHistory } from './history'
import RecentFiles from './reader/RecentFiles.vue'
import PaneLayout from './tabs/PaneLayout.vue'
import ReadingPane from './tabs/ReadingPane.vue'
import { usePaneLayout } from './tabs/layout'
import { useReadingPanes } from './tabs/panes'
import type { CloseTabs, ReadingTab } from './tabs/tabs'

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
const height = ref(window.innerHeight)
const wide = computed(() => width.value >= 840 && (width.value >= 1040 || height.value >= 420))
const defaultSidebarWidth = computed(() => Math.min(360, Math.max(320, width.value * 0.3)))
const sidebarWidth = ref<number>()
const draggingSidebar = ref(false)
// Reserve the sidebar during layout, before ResizeObserver runs. A transient full-width
// reader would clamp the horizontal scroll position of long lines.
const panelWidth = computed(() => {
  if (panel.value?.isCollapsed) return '0px'
  if (draggingSidebar.value) return `${panel.value!.getSize()}px`
  return sidebarWidth.value ? `${sidebarWidth.value}px` : 'clamp(320px, 30%, 360px)'
})

let fromRecent = false
const recentVisible = computed(() => wide.value ? recentPopover.value : page.value === 'recent')
const { panes, target, current, source, both, other, activate, select, close, splitTab, open, setLimit } =
  useReadingPanes(root, recentVisible, (path, recent, foreground) => {
    props.recent.recordOpen(path)
    if (!foreground) return
    fromRecent = recent
    if (recent) recentPopover.value = false
    page.value = 'source'
  })
type Pane = typeof panes[number]
const area = useTemplateRef('area')
const tools = useTemplateRef('tools')
const { solo, direction, split, canFit, canRotate, rotate } = usePaneLayout(area, both, wide)
const first = computed(() => split.value ? panes[0]! : current.value)
const topRight = computed(() => split.value && direction.value === 'horizontal' ? panes[1]! : first.value)
const opening = computed(() => panes.filter(pane => pane.pending?.from === 'files' ||
  (pane.pending?.from === 'recent' && !recentVisible.value)))
const openingPaths = computed(() => opening.value.map(pane => pane.pending!.path))
const unsupported = computed(() => {
  const pane = panes.find(pane => pane.unsupported)
  if (pane?.unsupported) return { ...pane.unsupported, pane }
})
const recentList = computed(() => ({
  visible: recentVisible.value,
  current: source.value?.path,
  recent: props.recent,
  managing: managing.value,
  canSplit: !!source.value,
  pending: panes.flatMap(pane => pane.pending?.from === 'recent' ? [pane.pending.path] : []),
  failures: panes.flatMap(pane => pane.recentFailure ? [pane.recentFailure] : []),
}))
const readingVisible = computed(() => wide.value || page.value === 'source')
const visibleFileName = computed(() => readingVisible.value && source.value
  ? displayPath(source.value.path.split('/').pop()!) : undefined)
defineExpose({ visibleFileName })

// A smaller window can temporarily constrain the sidebar. Only user resizing changes the preferred width.
function rememberSidebarWidth() {
  if (panel.value?.isExpanded) sidebarWidth.value = panel.value.getSize()
}

function dragSidebar(dragging: boolean) {
  draggingSidebar.value = dragging
  if (!dragging) rememberSidebarWidth()
}

function resizeSidebarByKey() {
  // Reka handles the same keydown after this listener.
  requestAnimationFrame(rememberSidebarWidth)
}

function restoreSidebarWidth() {
  panel.value?.resize(sidebarWidth.value ?? defaultSidebarWidth.value)
}

function toggleSidebar() {
  if (panel.value?.isCollapsed) restoreSidebarWidth()
  else panel.value?.collapse()
}

watchPostEffect(onCleanup => {
  const resize = new ResizeObserver(([entry]) => {
    const { width: nextWidth, height: nextHeight } = entry!.contentRect
    if (width.value === nextWidth && height.value === nextHeight) return
    width.value = nextWidth
    height.value = nextHeight
    if (wide.value && panel.value?.isExpanded) restoreSidebarWidth()
  })
  resize.observe(browser.value!)
  onCleanup(() => resize.disconnect())
})

watch(wide, () => {
  if (recentPopover.value || page.value === 'recent') cancelRecent()
  recentPopover.value = false
  page.value = source.value ? 'source' : 'files'
})

watch(() => recentVisible.value && session.state !== 'expired',
  visible => { if (visible) void props.recent.load() }, { immediate: true })
watch(recentVisible, visible => {
  if (visible) return
  managing.value = false
  for (const pane of panes) pane.recentFailure = undefined
})

function cancelRecent(path?: string) {
  for (const pane of panes) {
    if (!path || pane.pending?.path === path || pane.recentFailure?.path === path) pane.cancelRecent()
  }
}

function manageRecent() {
  for (const pane of panes) {
    if (pane.pending) pane.cancel()
  }
}

function toggleRecent(visible: boolean) {
  if (!visible) cancelRecent()
  recentPopover.value = visible
}

function files(revealSelection = false) {
  if (!wide.value) {
    if (page.value === 'recent') cancelRecent()
    else target.value.cancel()
  }
  page.value = 'files'
  if (wide.value && panel.value?.isCollapsed) restoreSidebarWidth()
  nextTick(() => list.value?.focus(revealSelection))
}

function browse(location: Location, action?: DirectoryAction) {
  if (!wide.value && action !== 'refresh') target.value.cancel()
  navigate(location, action)
}

function fold(path: string) {
  if (!wide.value) target.value.cancel()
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

function openFile(path: string, item: DirectoryEntry, aside = false) {
  selectFile(path)
  if (aside) solo.value = false
  open({ path, item, from: 'files' }, aside)
}

function openRecent(path: string, aside = false) {
  if (aside) solo.value = false
  open({ path, from: 'recent' }, aside)
}

function closeTab(pane: Pane, tab: ReadingTab, mode: CloseTabs) {
  close(pane, tab, mode)
  if (!wide.value && !source.value) back()
}

// Rotating or switching moves the button to the other pane's header.
function followButton(event: MouseEvent, selector: string) {
  if (!event.detail) nextTick(() => area.value?.querySelector<HTMLButtonElement>(selector)?.focus())
}
</script>

<template>
  <main ref="browser" class="browser" :class="{ narrow: !wide, reading: page !== 'files' }">
    <SplitterGroup direction="horizontal" class="panes">
      <SplitterPanel ref="panel" class="explorer" collapsible size-unit="px"
                     :min-size="300" :default-size="defaultSidebarWidth"
                     :style="{ flex: `0 0 ${panelWidth}` }">
        <PathBar :location="directory" :busy="reading.size > 0" :tree="view === 'tree'" @collapse="fold('')"
                 @navigate="browse" @cancel="cancel">
          <RefreshFailure v-if="view === 'tree' && rootRefreshError" :error="rootRefreshError" root
                          @retry="retryRefresh('')" />
          <FileOptions />
        </PathBar>
        <DirectoryList ref="list" :directory="directory" :cursor="cursor" @move-cursor="moveCursor"
                       :revealed-path="revealedPath" :opening="openingPaths" :can-split="!!source"
                       :reading="reading" :branches="view === 'tree' ? branches : undefined"
                       @navigate="browse" @collapse="fold" @retry-refresh="retryRefresh" @open="openFile" />
      </SplitterPanel>
      <SplitterResizeHandle class="grip" :disabled="!wide" :aria-label="t('resizeFiles')"
                            @dragging="dragSidebar" @keydown.left.right.end="resizeSidebarByKey"
                            @keydown.enter.capture.prevent="toggleSidebar" />
      <SplitterPanel class="reader" :min-size="44">
        <header v-if="!wide && page === 'recent'" class="reader-top">
          <button class="toolbar-button" :aria-label="t('back')" @click="back"><ArrowLeft :size="19" /></button>
          <h2>{{ t('recentFiles') }}</h2>
          <HistoryActions v-model="managing" :recent="recent" @cancel="manageRecent" />
          <button v-if="source" class="toolbar-button" :title="t('resumeReading')" :aria-label="t('resumeReading')"
                  @click="cancelRecent(); page = 'source'">
            <BookOpen :size="19" />
          </button>
        </header>
        <RecentFiles v-if="!wide" v-bind="recentList" @open="openRecent" @cancel="cancelRecent" />

        <!-- Apply visibility before child mounted hooks measure the editor width. -->
        <div ref="area" class="reading-area" :class="{ hidden: !readingVisible }">
          <SplitterGroup :direction="direction">
            <template v-for="pane in panes" :key="pane.index">
              <SplitterResizeHandle v-if="pane.index" v-show="split" :disabled="!split || !readingVisible"
                                    class="divider" :aria-label="t('resizePanes')" />
              <SplitterPanel class="reading-panel" :class="{ hidden: !split && current !== pane }" :min-size="28">
                <ReadingPane v-if="readingVisible && (split || current === pane)"
                             :root="root" :group="pane.group" :other-tabs="other(pane).group.tabs"
                             :wide="wide" :split="split" :current="current === pane" :tools="tools"
                             :refreshing="pane.pending?.from === 'refresh'"
                             :refreshed="pane.refreshed"
                             @refresh="path => pane.open({ path, from: 'refresh' })"
                             @activate="activate(pane)" @select="select(pane, $event)" @limit="setLimit"
                             @close="(tab, mode) => closeTab(pane, tab, mode)" @locate="locateSource"
                             @split="solo = false; splitTab(pane, $event)">
                  <template v-if="pane === first" #start>
                    <button v-if="wide" class="toolbar-button" :aria-label="t('toggleFiles')" :title="t('toggleFiles')"
                            @click="toggleSidebar">
                      <PanelLeft :size="18" />
                    </button>
                    <button v-else class="toolbar-button" :aria-label="t('back')" @click="back">
                      <ArrowLeft :size="19" />
                    </button>
                  </template>
                  <template #end="{ open: compare }">
                    <PaneLayout v-if="pane.group.active" :both="both" :solo="solo" :direction="direction"
                                :can-fit="canFit" :can-rotate="pane === topRight && canRotate"
                                @split="compare(pane.group.active)" @maximize="activate(pane); solo = true"
                                @restore="solo = false" @rotate="rotate(); followButton($event, '.rotate-panes')"
                                @switch="activate(other(pane)); followButton($event, '.pane-action')" />
                    <PopoverRoot v-if="wide && pane === topRight" :open="recentPopover" @update:open="toggleRecent">
                      <PopoverTrigger class="toolbar-button" :title="t('recentFiles')" :aria-label="t('recentFiles')">
                        <History :size="18" />
                      </PopoverTrigger>
                      <PopoverPortal>
                        <PopoverContent class="workspace-popover recent-popover" align="end" :side-offset="4"
                                        :collision-padding="8" :aria-label="t('recentFiles')">
                          <header class="reader-top density-aware">
                            <h2>{{ t('recentFiles') }}</h2>
                            <HistoryActions v-model="managing" :recent="recent" @cancel="cancelRecent" />
                          </header>
                          <RecentFiles v-bind="recentList" @open="openRecent" @cancel="cancelRecent" />
                        </PopoverContent>
                      </PopoverPortal>
                    </PopoverRoot>
                    <button v-else-if="pane === topRight" class="toolbar-button" :title="t('recentFiles')"
                            :aria-label="t('recentFiles')" @click="page = 'recent'">
                      <History :size="18" />
                    </button>
                  </template>
                </ReadingPane>
              </SplitterPanel>
            </template>
          </SplitterGroup>
        </div>
        <div ref="tools" class="reader-tools" />
      </SplitterPanel>
    </SplitterGroup>

    <div v-if="opening.length" class="openings">
      <div v-for="pane in opening" :key="pane.index" class="opening" role="status">
        <LoaderCircle class="shrink-0 animate-spin" :size="16" />
        <bdi>{{ displayPath(pane.pending!.path) }}</bdi>
        <button class="toolbar-button" :aria-label="t('stopLoading')" @click="pane.cancel"><X :size="17" /></button>
      </div>
    </div>
    <nav v-if="!wide" class="pages">
      <button :aria-current="page === 'files' ? 'page' : undefined" @click="files()">
        <Files :size="19" />{{ t('files') }}
      </button>
      <button :aria-current="page !== 'files' ? 'page' : undefined" @click="read">
        <BookOpen :size="19" />{{ t('reading') }}
      </button>
    </nav>
    <FileActions v-if="unsupported" :key="unsupported.pane.index"
                 :location="{ root, path: unsupported.path }" :item="unsupported.item"
                 :message="unsupported.message" :size="unsupported.size" @close="unsupported.pane.cancel" />
  </main>
</template>

<style scoped>
.browser {
  --workspace-bar-height: 48px;
  container-type: size;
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

.explorer { max-width: 56%; }
.browser:not(.narrow) .explorer[data-state="collapsed"] { visibility: hidden; }

.grip {
  width: 5px;
  margin-right: -5px;
  z-index: 1;
  background: linear-gradient(to right, var(--border) 1px, transparent 1px);
}

.grip:hover, .grip:focus-visible, .grip[data-state="drag"] {
  background: var(--accent);
}

.reading-area {
  flex: 1;
  min-height: 0;
  container-type: size;
}

.reader-tools { container-type: inline-size; }

.reading-panel {
  min-width: 0;
  min-height: 0;
}

[data-orientation="horizontal"] > .reading-panel { min-width: min(250px, 48cqw); }
[data-orientation="vertical"] > .reading-panel { min-height: min(135px, 48cqh); }

.browser:not(.narrow) [data-orientation="vertical"] > .reading-panel { min-height: min(175px, 48cqh); }

.divider {
  position: relative;
  flex: 0 0 9px;
  display: grid;
  place-items: center;
  background: var(--page);
  color: var(--input-border);
  border: solid var(--border);
}

.divider::before {
  content: '';
  border-radius: 2px;
  background: currentColor;
}

.divider[data-orientation="horizontal"] { border-width: 0 1px; }
.divider[data-orientation="vertical"] { border-width: 1px 0; }
.divider[data-orientation="horizontal"]::before { width: 3px; height: 36px; }
.divider[data-orientation="vertical"]::before { width: 36px; height: 3px; }
.divider:focus-visible, .divider[data-state="drag"], .divider:hover { color: var(--accent); }

/* Separate the touch targets at the junction with the sidebar handle. */
.browser:not(.narrow) .divider[data-orientation="vertical"] {
  margin-left: 36px;
}

.browser:not(.narrow) .divider[data-orientation="vertical"]::after {
  content: '';
  position: absolute;
  right: 100%;
  inset-block: -1px;
  width: 36px;
  border-block: inherit;
  background: inherit;
  pointer-events: none;
}

.explorer > .path-bar, .reader-top {
  min-height: var(--workspace-bar-height);
}

.explorer > .path-bar {
  align-items: center;
  padding-block: 0;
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

.reader .toolbar-button[data-state="open"] {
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

.openings {
  position: absolute;
  bottom: 54px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-self: center;
  max-width: min(440px, 92%);
}

.opening {
  display: flex;
  align-items: center;
  gap: 10px;
  align-self: center;
  max-width: 100%;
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

@container (width < 840px) or ((width < 1040px) and (height < 420px)) {
  .grip { display: none; }
  .explorer { max-width: none; }
  .explorer, .reader {
    position: absolute;
    inset: 0;
  }
}

.narrow.reading .explorer, .narrow:not(.reading) .reader {
  visibility: hidden;
}
</style>
