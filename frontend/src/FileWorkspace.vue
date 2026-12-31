<script setup lang="ts">
import { ArrowLeft, BookOpen, Files, GitBranch, History, LoaderCircle, PanelLeft, Search, X } from '@lucide/vue'
import {
  PopoverPortal, PopoverRoot, PopoverTrigger, SplitterGroup, SplitterPanel, SplitterResizeHandle,
} from 'reka-ui'
import {
  computed, nextTick, onMounted, onScopeDispose, ref, shallowReactive, shallowRef, useTemplateRef, watch, watchPostEffect,
} from 'vue'
import { useI18n } from 'vue-i18n'

import HistoryActions from './HistoryActions.vue'
import type { DirectoryEntry } from './api/directory'
import { decodeFile, type TextEncoding } from './api/file'
import type { Repository } from './api/git'
import { onLoginDismissed, session } from './auth/session'
import DirectoryList from './files/DirectoryList.vue'
import FileOptions from './files/FileOptions.vue'
import PathBar from './files/PathBar.vue'
import RefreshFailure from './files/RefreshFailure.vue'
import { useFileBrowser } from './files/browser'
import {
  absolutePath, childOnReturn, displayPath, relativePath, type Directory, type DirectoryAction, type Location,
} from './files/directory'
import { view } from './files/listing'
import ChangesPanel from './git/ChangesPanel.vue'
import { useRepositories } from './git/repositories'
import { restoreOrder, type ChangeTarget, type DiffEntry } from './git/reviewOrder'
import { useWorkspaceStatus } from './git/workspaceStatus'
import type { RecentFiles as FileHistory } from './history'
import { useNotices } from './notices'
import { PopoverContent } from './overlays'
import { autoRefreshEnabled } from './preferences'
import { rememberEncoding } from './preferences/encodings'
import { bookmark, contextSide } from './reader/context'
import type { ViewPosition } from './reader/editor'
import {
  diffTarget, fileTarget, fileInfo, localFile, tabLabel, tabPath, type DiffBookmark, type DiffPage, type DiffTab,
  type Expansion, type ReadingPage, type ReadingTarget, type Source, type SourceChoice,
} from './reader/reader'
import type { FileLink } from './router/links'
import { useNavigation, type Arrival, type Sidebar, type Visit } from './router/navigation'
import RecentFiles from './reader/RecentFiles.vue'
import SearchPanel from './search/SearchPanel.vue'
import type { SearchMode, SearchTarget } from './search/search'
import PaneLayout from './tabs/PaneLayout.vue'
import ReadingPane from './tabs/ReadingPane.vue'
import { usePaneLayout } from './tabs/layout'
import { useReadingPanes } from './tabs/panes'
import { useTabRefresh } from './tabs/refresh'
import { tabKey, tabsForReload, type CloseTabs, type ReadingTab, type SavedTab } from './tabs/tabs'
import { isWatching } from './updates'
import { saveOnHide, type WorkspaceSnapshot } from './workspaceStorage'

const props = defineProps<{ initial: Directory; recent: FileHistory; arrival?: Arrival; saved?: WorkspaceSnapshot }>()
const emit = defineEmits<{ visit: [root: string, visit: Visit] }>()
const { t } = useI18n()
const root = props.initial.root
const { visit, file, git: link } = props.arrival ?? {}
const saved = props.saved
const linkedDiff = shallowRef(link === 'invalid' ? undefined : link)
const navigation = useNavigation(visit, saved?.navigation, target => emit('visit', root, target))
const notices = useNotices()
const browser = useTemplateRef('browser')
const panel = useTemplateRef('panel')
const list = useTemplateRef('list')
const page = ref<'browser' | 'source' | 'recent'>(navigation.displayed && saved?.reading ? 'source' : 'browser')
const changesPanel = useTemplateRef('changesPanel')
const searchPanel = useTemplateRef('searchPanel')
const sidebar = ref<Sidebar>(linkedDiff.value ? 'changes' : saved?.sidebar ??
  (visit?.kind === 'changes' || visit?.kind === 'diff' || (visit?.kind === 'file' && visit.version) ? 'changes' : 'files'))
const recentPopover = ref(false)
const managing = ref(false)
const width = ref(window.innerWidth)
const height = ref(window.innerHeight)
const wide = computed(() => width.value >= 840 && (width.value >= 1040 || height.value >= 420))
const sidebarVisible = computed(() => wide.value ? !panel.value?.isCollapsed : page.value === 'browser')
const filesVisible = computed(() => sidebarVisible.value && sidebar.value === 'files')
const searchVisible = computed(() => sidebarVisible.value && sidebar.value === 'search')
// Read defaults on first use, then keep both searches alive when switching panels.
const searchOpened = computed<boolean>(opened => opened || !!saved?.search || sidebar.value === 'search')
const changesVisible = computed(() => sidebarVisible.value && sidebar.value === 'changes')
const {
  directory, branches, cursor, navigate, collapse, moveCursor, selectFile, reading, cancel, retryRefresh,
  cancelNavigation: cancelDirectoryNavigation, locate, restoreDirectory, revealedPath, snapshot, resume, listPosition,
} = useFileBrowser(props.initial, filesVisible, recordDirectory)
const listing = computed(() => view.value === 'tree' ? branches.get('')! : directory.value)
const defaultSidebarWidth = computed(() => Math.min(360, Math.max(320, width.value * 0.3)))
const sidebarWidth = ref(saved?.sidebarWidth)
let ratio = saved?.ratio
const draggingSidebar = ref(false)
// Reserve the sidebar during layout, before ResizeObserver runs. A transient full-width
// reader would clamp the horizontal scroll position of long lines.
const panelWidth = computed(() => {
  if (panel.value?.isCollapsed ?? saved?.collapsed) return '0px'
  if (draggingSidebar.value) return `${panel.value!.getSize()}px`
  return sidebarWidth.value ? `${sidebarWidth.value}px` : 'clamp(320px, 30%, 360px)'
})

const readers = useTemplateRef('readers')
const recentVisible = computed(() => wide.value ? recentPopover.value : page.value === 'recent')
const {
  panes, current, source, both, other, activate, select, close, splitTab, setLimit,
  visibleOpenings, recentReads, cancelRecent, cancelOpenings,
} = useReadingPanes(root, recentVisible, saved, readingPath, tabPosition)
type Pane = typeof panes[number]
const area = useTemplateRef('area')
const tools = useTemplateRef('tools')
const { solo, preferred, direction, split, canFit, canRotate, rotate } = usePaneLayout(area, both, wide, saved)
const first = computed(() => split.value ? panes[0]! : current.value)
const topRight = computed(() => split.value && direction.value === 'horizontal' ? panes[1]! : first.value)
const openingPaths = computed(() => visibleOpenings.value.flatMap(({ request }) => request.root ? [] : [request.path]))
const recentList = computed(() => ({
  visible: recentVisible.value,
  current: localFile(source.value) ? source.value.path : undefined,
  recent: props.recent,
  managing: managing.value,
  canSplit: !!source.value,
  ...recentReads.value,
}))
const readingVisible = computed(() => wide.value || page.value === 'source')

function paneVisible(pane: Pane) {
  return readingVisible.value && (split.value || current.value === pane)
}

const initialRepo = saved?.repository?.path ??
  (visit?.kind === 'diff' ? visit.repositoryPath : visit?.kind === 'file' ? visit.version?.repositoryPath : undefined)
const discoveryFolders = computed(() => {
  // Include known nested repositories even when their original file tab is closed.
  const folders = ['']
  function include(path?: string) {
    const relative = path && relativePath(root, path)
    if (relative?.includes('/')) folders.push(relative)
  }
  include(initialRepo)
  for (const pane of panes) {
    const file = pane.group.active?.source
    if (localFile(file) && file.path.includes('/')) folders.push(file.path.slice(0, file.path.lastIndexOf('/')))
    else include(repositoryPath(file))
  }
  return folders
})
function repositoryPath(file?: ReadingPage) {
  return file?.scope ? file.repositoryPath : file?.version?.repositoryPath
}

const readingRepositories = computed(() => {
  const paths = new Set<string>()
  for (const pane of panes) {
    for (const tab of pane.group.tabs) {
      const path = repositoryPath(tab.source)
      if (path) paths.add(path)
    }
    const pending = repositoryPath(pane.pending)
    if (pending) paths.add(pending)
  }
  return paths
})
const gitVisible = computed(() => changesVisible.value ||
  panes.some(pane => paneVisible(pane) && repositoryPath(pane.group.active?.source)))
const linkedRoot = computed(() => linkedDiff.value?.root)
const git = useRepositories(root, discoveryFolders, readingRepositories, gitVisible, linkedRoot, initialRepo)
git.workspace.follow(computed(() => {
  if (!autoRefreshEnabled('git') || git.scanning.value?.refreshPath) return
  if (filesVisible.value) return 'files'
  if (changesVisible.value) return 'changes'
}))

function gitAccess(file?: ReadingPage) {
  const path = repositoryPath(file)
  if (path && file?.root) return git.accessFor(path, file.root)
}

const { refresh: refreshTab, retry: retryTab, cancel: cancelRefresh } = useTabRefresh(
  root, panes, paneVisible, { reader: readerOf, position: tabPosition },
  git.ready, page => gitAccess(page) === 'trusted', git.readFailed,
)

function readingPath(file: Pick<Source, 'root' | 'path'>): string {
  return displayPath(tabPath(file, git.actualFolder.value))
}

// Only the active pane needs previous/next controls. Keep the original
// filter even when the sidebar now shows a different list or repository.
const pendingReview = computed(() => {
  const file = source.value
  if (readingVisible.value && file?.scope && file.content && file.order && !file.order.entries.length) return file
})
const otherRepo = computed(() => {
  const root = pendingReview.value?.root
  if (root && root !== git.selected.value?.root) return git.repositoryFor(root)
})
const otherStatus = useWorkspaceStatus(otherRepo, git.ready, git.readFailed)
watch([pendingReview, () => (otherRepo.value ? otherStatus : git.workspace).status.value], ([diff, status]) => {
  if (!diff?.order || !status?.updated || (otherRepo.value ?? git.selected.value)?.root !== diff.root) return
  diff.order = restoreOrder(diff.order, diff.scope, status)
})
watch(() => {
  if (!git.ready.value || otherStatus.reading.value || !otherStatus.error.value) return
  const repo = otherRepo.value
  if (repo?.access === 'trusted') return repo.path
}, (path, _, cleanup) => {
  if (!path) return
  notices.show('review', {
    message: 'git.error.reviewList', name: displayPath(path.split('/').pop() || '/'),
    retry: otherStatus.retry,
  })
  cleanup(() => notices.close('review'))
})

watch(() => git.selected.value?.root, root => {
  for (const pane of panes) {
    const request = pane.pending
    if (request?.from === 'changes' || request?.from === 'conflict') pane.cancel()
    // An incoming link selects its own repository. History visits are independent of the sidebar.
    else if (request?.from === 'navigation' && request.scope && request.root !== root) request.dismiss?.()
  }
})
for (const pane of panes) {
  // Check trust before starting a server read. Layout changes can wait
  // until both pane dimensions have settled.
  watch(() => {
    const request = pane.pending
    if (!request?.scope && !request?.version) return
    // Restoring tabs can race discovery. The server verifies every request.
    if (gitAccess(request) === 'untrusted') return request
  }, denied => {
    if (denied) pane.denyGit(denied)
  }, { flush: 'sync' })
  watch(() => {
    const request = pane.pending
    if (!request?.scope) return false
    if (!('page' in request)) return false
    return !paneVisible(pane)
  }, hidden => { if (hidden) pane.cancel() })
}
const readingTitle = computed(() => {
  if (!readingVisible.value || !source.value) return
  const name = displayPath(source.value.path.split('/').pop()!)
  const label = tabLabel(source.value, t)
  return label ? `${name} (${label})` : name
})
defineExpose({ readingTitle, traverse, setTabLimit: setLimit })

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
  page.value = source.value ? 'source' : 'browser'
})

watch(() => recentVisible.value && session.state !== 'expired',
  visible => { if (visible) void props.recent.load() }, { immediate: true })
watch(recentVisible, visible => {
  if (!visible) managing.value = false
})

function manageRecent() {
  for (const pane of panes) {
    if (pane.opening) pane.cancel()
  }
}

function toggleRecent(visible: boolean) {
  if (!visible) cancelRecent()
  recentPopover.value = visible
}

type FileVisit = Extract<Visit, { kind: 'file' }>
type EditorTarget = ReadingTarget & { file: Source }
const destinations = shallowReactive<(EditorTarget | undefined)[]>([])

function tabPosition({ id, source }: ReadingTab): ViewPosition | undefined {
  if (source.scope) return
  return positionOf(id, source.position)
}

function readerOf(key: symbol) {
  for (const pane of readers.value ?? []) {
    if (pane?.reader?.tabId === key) return pane.reader
  }
}

function positionOf(key: symbol | undefined, stored?: Source['position']): ViewPosition | undefined {
  const position = key && readerOf(key)?.position()
  if (position) return position
  return stored && 'viewport' in stored ? stored.viewport : stored
}

saveOnHide(() => {
  remember()
  const repo = git.selected.value
  return {
    root, navigation: navigation.snapshot(), browser: snapshot(list.value!.scrollTop()),
    sidebar: sidebar.value, search: searchPanel.value?.snapshot(),
    repository: repo ? { root: repo.root, path: repo.path, list: changesPanel.value?.snapshot() } : saved?.repository,
    hadPausedTabs: panes.some(pane => pane.group.tabs.some(({ source }) => source.paused)),
    tabs: panes.map(pane => tabsForReload(pane.group.tabs.map(({ source, id, pinned, lastUsed }): SavedTab => {
      if (source.scope) return { ...diffTarget(source), pinned, lastUsed, bookmark: bookmarkDiff(pane.index, id, source) }
      return { ...fileTarget(source), pinned, lastUsed, position: positionOf(id, source.position) }
    }))),
    active: current.value.index, reading: page.value !== 'browser' && !!source.value,
    solo: solo.value, direction: preferred.value, ratio,
    sidebarWidth: sidebarWidth.value, collapsed: !!panel.value?.isCollapsed,
  }
})

function bookmarkDiff(pane: number, id: symbol | undefined, stored?: ReadingPage): DiffBookmark | undefined {
  const reader = readers.value?.find(item => item?.index === pane)?.comparison()
  if (reader && reader.tabId === id) return bookmark(reader.page, reader.snapshot())
  if (stored?.scope) return stored.content ? bookmark(stored) : stored.bookmark
}

// Take the position from the visit being left, even if focus has since moved to the other pane.
function remember(beforeJump?: ViewPosition) {
  const previous = navigation.displayed
  const bookmark = navigation.current
  if (!previous || !bookmark) return
  if (previous.kind === 'changes' || previous.kind === 'search') return
  if (previous.kind === 'directory') {
    bookmark.list = listPosition(list.value!.scrollTop())
    return
  }
  const { pane } = previous
  // Closing a tab removes it from the group before its reader unmounts.
  const group = panes[pane]!.group
  const id = bookmark.tab
  const file = group.tabs.find(item => item.id === id)?.source
  if (previous.kind === 'diff') {
    const position = bookmarkDiff(pane, id, file)
    if (position) bookmark.diff = position
    return
  }
  const position = beforeJump && pane === current.value.index && id === group.active?.id ? beforeJump
    : positionOf(id, file?.scope ? undefined : file?.position)
  if (position) bookmark.position = position
}

// Cancel on a new choice. A slow read finishing later must leave newer choices alone.
function cancelFileNavigation() {
  linkedDiff.value = undefined
  destinations.length = 0
  notices.close('position')
  for (const pane of panes) pane.cancelNavigation()
}
onScopeDispose(() => notices.close('position'))

function cancelArrival() {
  cancelDirectoryNavigation()
  cancelFileNavigation()
}

function cancelFileOpenings() {
  cancelFileNavigation()
  cancelOpenings()
}

function leavePage() {
  cancelDirectoryNavigation()
  cancelFileOpenings()
}

function recordDiff(pane: number, diff: DiffTab, id: symbol, from?: Sidebar | 'recent') {
  navigation.record({ kind: 'diff', pane, ...diffTarget(diff) }, id, from)
}

type DiffOrigin = { tab: symbol; diff: DiffPage; bookmark: DiffBookmark }

function recordOrigin(pane: number, { tab, diff, bookmark }: DiffOrigin) {
  // Focusing another pane doesn't add a visit. Back must still return to
  // the Diff that was visible there when the jump began.
  const previous = navigation.displayed
  if (previous?.kind !== 'diff' || navigation.current?.tab !== tab) {
    remember()
    recordDiff(pane, diff, tab)
  }
  navigation.current!.diff = bookmark
}

// A sidebar visit or a change of pane focus can leave a different tab
// visible from the one in history. Save its position before leaving it.
function rememberBeforeJump(tab: ReadingTab | undefined, before?: ViewPosition) {
  remember(before)
  if (!readingVisible.value || (!before && !navigation.displayed)) return
  if (!tab?.source.content || navigation.current?.tab === tab.id) return
  const pane = current.value
  const { id, source } = tab
  if (source.scope) {
    recordDiff(pane.index, source, id)
    navigation.current!.diff = bookmarkDiff(pane.index, id, source)
  } else {
    const position = before ?? positionOf(id, source.position)
    navigation.record({ kind: 'file', pane: pane.index, ...fileTarget(source), position }, id)
  }
}

function showFile({ from, previous, link, visit, jump }: {
  from?: Sidebar | 'recent'
  previous?: ReadingTab
  link?: FileLink & { pane: number }
  visit?: FileVisit
  jump?: { pane: number; foreground: boolean; position?: ReadingTarget['position']; origin?: DiffOrigin }
} = {}) {
  const target = visit ?? link ?? jump
  const pane = target?.pane ?? current.value.index
  // A jump can finish after focus moved. Position that pane without
  // changing the active visit or the other pane's destination.
  const background = jump && !jump.foreground
  if (!background && !split.value && pane !== current.value.index) return
  const { source: file, id } = panes[pane]!.group.active!
  if (!target) {
    // Moving focus between panes doesn't record a visit. Remember the replaced
    // tab only when history still points at the other pane, not a directory.
    const last = navigation.displayed
    if (previous && previous.id !== id && last && 'pane' in last && last.pane !== pane) rememberBeforeJump(previous)
    else remember()
  }
  if (!background) page.value = 'source'
  if (file.scope) return recordDiff(pane, file, id, from)
  const { path, root, version } = fileTarget(file)
  const coordinates = jump?.position ?? link?.position
  const next: EditorTarget = {
    file,
    position: visit ? navigation.destination?.position ?? visit.position : coordinates,
    dismiss() {
      if (destinations[pane] === next) destinations[pane] = undefined
    },
    arrived(position) {
      if (destinations[pane] !== next) return
      destinations[pane] = undefined
      if (!position && coordinates) {
        if (file.content && !('error' in file.content)) notices.show('position', { message: 'reader.jump.outOfRange', path: displayPath(path) })
        if (link) return
      }
      if (background || (jump && pane !== current.value.index)) return
      if (visit) navigation.restored(visit, id)
      else {
        if (jump?.origin) recordOrigin(pane, jump.origin)
        navigation.record({ kind: 'file', pane, root, version, path, position }, id, from)
      }
    },
  }
  destinations[pane] = next
}

function jumped(pane: Pane, before: ViewPosition, position: ViewPosition) {
  if (current.value !== pane) return
  const file = source.value
  if (!file || file.scope) return
  cancelArrival()
  current.value.cancelOpening()
  activate(current.value)
  const tab = current.value.group.active!
  rememberBeforeJump(tab, before)
  navigation.record({ kind: 'file', pane: current.value.index, ...fileTarget(file), position }, tab.id)
}

function recordDirectory(path = directory.value.path) {
  remember()
  navigation.record({ kind: 'directory', path })
}

function showList(revealSelection = false) {
  sidebar.value = 'files'
  page.value = 'browser'
  if (wide.value && panel.value?.isCollapsed) restoreSidebarWidth()
  nextTick(() => list.value?.focus(revealSelection))
}

function files() {
  if (page.value === 'browser' && sidebar.value === 'files') return
  leavePage()
  if (navigation.displayed?.kind !== 'directory') recordDirectory()
  showList()
}

function showPanel(name: 'changes' | 'search') {
  sidebar.value = name
  page.value = 'browser'
  if (wide.value && panel.value?.isCollapsed) restoreSidebarWidth()
}

function visitPanel(name: 'changes' | 'search') {
  leavePage()
  if (navigation.displayed?.kind !== name) {
    if (name === 'search') rememberBeforeJump(current.value.group.active)
    else remember()
    navigation.record({ kind: name })
  }
  showPanel(name)
}

function changes() {
  visitPanel('changes')
}

function search(mode?: SearchMode, subdir?: string) {
  if (wide.value) {
    linkedDiff.value = undefined
    sidebar.value = 'search'
    if (panel.value?.isCollapsed) restoreSidebarWidth()
  } else visitPanel('search')
  nextTick(() => searchPanel.value?.focus(mode, subdir))
}

function searchShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.repeat) return
  const mac = /Mac|iPhone|iPad/.test(navigator.platform)
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return
  const key = event.key.toLowerCase()
  const mode = key === 'p' && !event.shiftKey ? 'files' : key === 'f' && event.shiftKey ? 'content' : undefined
  if (!mode || document.querySelector('.dialog-overlay')) return
  event.preventDefault()
  search(mode)
}

window.addEventListener('keydown', searchShortcut)
onScopeDispose(() => window.removeEventListener('keydown', searchShortcut))

// The file browser handles its own in-flight requests, including repeated clicks.
function chooseDirectory() {
  if (!wide.value) cancelFileOpenings()
  else if (view.value === 'list') cancelFileNavigation()
}

function browse(location: Location, action?: DirectoryAction) {
  if (action !== 'refresh') chooseDirectory()
  navigate(location, action)
}

function fold(path: string) {
  chooseDirectory()
  collapse(path)
}

function back(file = source.value) {
  if (page.value === 'recent') return files()
  const from = navigation.current?.origin
  if (from?.step !== undefined) {
    if (navigation.returnTo(from.step)) return
    if (from.panel === 'files') return files()
  }
  if (from?.panel === 'changes') changes()
  else if (from?.panel === 'search') visitPanel('search')
  else if (from?.panel === 'recent') showRecent()
  else if (localFile(file)) {
    const path = file.path
    leavePage()
    showList()
    restoreDirectory(path.slice(0, Math.max(0, path.lastIndexOf('/'))), path, recordDirectory)
  } else files()
}

function locateSource(file: string) {
  const switched = !wide.value
  chooseDirectory()
  showList(true)
  locate(file, path => {
    if (switched || (view.value === 'list' && path !== directory.value.path)) recordDirectory(path)
  })
}

function read() {
  if (page.value !== 'browser') return
  leavePage()
  if (!source.value) page.value = 'recent'
  else showFile({ from: sidebar.value })
}

function showRecent() {
  leavePage()
  page.value = 'recent'
}

function openPath(path: string, from: 'files' | 'recent', aside: boolean, item?: DirectoryEntry) {
  const pane = aside ? other(current.value) : current.value
  function choose(retrying = false) {
    cancelArrival()
    const previous = aside ? undefined : pane.group.active
    if (pane !== current.value) solo.value = false
    activate(pane)
    pane.open({
      path, item, from, retrying, retry: () => choose(true),
      opened(foreground) {
        const recent = from === 'recent'
        if (recent || from === 'files') props.recent.recordOpen(path)
        if (!foreground) return
        if (recent) recentPopover.value = false
        showFile({ from, previous })
      },
    })
  }
  choose()
}

function openFile(path: string, item: DirectoryEntry, aside = false) {
  selectFile(path)
  openPath(path, 'files', aside, item)
}

function openRecent(path: string, aside = false) {
  openPath(path, 'recent', aside)
}

function openResult({ path, position }: SearchTarget) {
  const pane = current.value
  function choose(retrying = false) {
    cancelArrival()
    activate(pane)
    const previous = pane.group.active
    pane.open({
      from: 'search', path, destination: position, retrying, retry: () => choose(true),
      opened(foreground) {
        props.recent.recordOpen(path)
        if (foreground) rememberBeforeJump(previous)
        showFile({ from: 'search', jump: { pane: pane.index, foreground, position } })
      },
    })
  }
  choose()
}

function openChange(repository: Repository, target: ChangeTarget) {
  const { path, scope } = target
  const pane = current.value
  const location = { root: repository.root, path }
  const local = scope ? undefined : relativePath(git.actualFolder.value, absolutePath(location))
  function choose(retrying = false) {
    cancelArrival()
    activate(pane)
    const previous = pane.group.active
    const action = {
      retrying, retry: () => choose(true),
      resolved: () => git.selected.value?.root !== repository.root,
      opened(foreground: boolean) {
        if (local) props.recent.recordOpen(local)
        if (foreground) showFile({ from: 'changes', previous })
      },
    }
    if (scope) {
      pane.open({
        ...action, from: 'changes', path, scope, order: target.order, root: repository.root,
        repositoryPath: repository.path, failed: git.readFailed,
      })
    } else {
      // Conflicts open the disk file, including siblings outside the tree.
      pane.open({ ...action, from: 'conflict', location, path: local ?? path, root: local ? undefined : repository.root })
    }
  }
  choose()
}

function reviewChange(pane: Pane, page: DiffPage, entry: DiffEntry) {
  const { root, repositoryPath, order } = page
  if (!order) return
  function choose(retrying = false) {
    cancelArrival()
    const previous = pane.group.active
    pane.open({
      from: 'review', root, repositoryPath, order, ...entry,
      failed(reason) {
        if (reason === 'gone') order?.gone.add(entry)
        git.readFailed(reason)
      },
      retrying, retry: () => choose(true), resolved: () => pane.group.active?.source !== page,
      opened(foreground) { if (foreground) showFile({ previous }) },
    })
  }
  choose()
}

function openSource(pane: Pane, diff: DiffPage, { side, line, blob }: SourceChoice) {
  // A rename can leave an unrelated new file at the old path.
  const location = { root: diff.root, path: diff.content.new.path }
  const local = !blob && relativePath(git.actualFolder.value, absolutePath(location))
  const tab = pane.group.active!.id
  const origin = { tab, diff, bookmark: bookmarkDiff(pane.index, tab, diff)! }
  const position = line ? { line, column: 1 } : undefined
  const { path, commit } = diff.content[side]
  const lines = diff.content[side] === contextSide(diff.content) ? diff.context?.lines : undefined
  function choose(retrying = false) {
    cancelArrival()
    activate(pane)
    const action = {
      from: 'diff' as const, retrying, retry: () => choose(true), resolved: () => pane.group.active?.source !== diff,
      opened(foreground: boolean) {
        if (local) props.recent.recordOpen(local)
        showFile({ jump: { pane: pane.index, foreground, position, origin } })
      },
    }
    if (blob) {
      const version = { repositoryPath: diff.repositoryPath, blob, commit }
      pane.open({ ...action, root: diff.root, path, version, lines, failed: git.readFailed })
    } else {
      pane.open({ ...action, location, destination: position, ...(local ? { path: local } : location) })
    }
  }
  choose()
}

function expandContext(pane: Pane, page: DiffPage, range: Expansion) {
  pane.open({ from: 'context', page, range, ...diffTarget(page), failed: git.readFailed })
}

function selectEncoding(pane: Pane, encoding?: TextEncoding) {
  const file = pane.group.active?.source
  if (!file || file.scope || file.version || !file.content) return
  cancelArrival()
  pane.cancelOpening()
  if (!('bytes' in file.content)) return refreshTab(pane.group.active!, { encoding })
  // The other pane may share the bytes, but keeps its own reading result.
  file.content = decodeFile(file.content, encoding)
  rememberEncoding({ root: file.root ?? root, path: file.path }, encoding)
}

function toggleWhitespace(pane: Pane, page: DiffPage) {
  pane.open({ from: 'whitespace', page, ...diffTarget(page), failed: git.readFailed })
}

// Restoring a visible tab must not activate its pane or create another visit.
function loadTab(pane: Pane, file: ReadingPage, from: 'resume' | 'tab', attempt?: 'retry' | 'allowLongScan') {
  if (from === 'tab') {
    cancelArrival()
    if (pane !== current.value) solo.value = false
    activate(pane)
  }
  const { root, path } = file
  const action = from === 'resume' ? { from } as const : {
    from, retrying: attempt === 'retry', retry: () => loadTab(pane, file, from, 'retry'),
    opened(foreground: boolean) { if (foreground) showFile() },
  } as const
  if (file.scope) {
    if (file.content) return
    const { repositoryPath, scope, filter, bookmark } = file
    pane.open({ ...action, root: file.root, path, scope, repositoryPath, filter, bookmark, failed: git.readFailed })
  } else if (file.version && root) {
    pane.open({ ...action, root, path, version: file.version, failed: git.readFailed })
  } else pane.open({ ...action, root, path, allowLongScan: attempt === 'allowLongScan' })
}

function selectTab(pane: Pane, tab: ReadingTab) {
  const changed = pane.group.active !== tab
  if (!tab.source.content) {
    if (changed) loadTab(pane, tab.source, 'tab')
    return
  }
  if (changed) cancelArrival()
  select(pane, tab)
  if (changed) showFile()
}

function compareFile(pane: Pane, file: ReadingPage) {
  const next = other(pane)
  solo.value = false
  const existing = file.paused
    ? next.group.tabs.find(({ source }) => source.paused && (source.scope || file.scope
      ? source.content === file.content : fileInfo(source) === fileInfo(file)))
    : next.group.find(tabKey(file))
  const destination = existing?.source ?? file
  if (!destination.content) return loadTab(next, destination, 'tab')
  cancelArrival()
  if (existing) select(next, existing)
  else splitTab(next, file)
  showFile()
}

function closeTab(pane: Pane, tab: ReadingTab, mode: CloseTabs) {
  const previous = source.value
  close(pane, tab, mode)
  if (source.value === previous) return remember()
  cancelArrival()
  pane.cancelOpening()
  if (source.value) showFile()
  else if (wide.value) {
    if (sidebar.value === 'files') recordDirectory()
    else visitPanel(sidebar.value)
  }
  else {
    // The last reader will unmount before the browser returns to the list.
    remember()
    back(previous)
  }
}

function restore(visit: Visit, retrying = false) {
  leavePage()
  if (visit.kind === 'changes' || visit.kind === 'search') {
    showPanel(visit.kind)
    return navigation.restored(visit)
  }
  if (visit.kind !== 'directory') {
    const { root, path } = visit
    const pane = panes[visit.pane]!
    activate(pane)
    const action = { from: 'navigation' as const, failed: git.readFailed, retrying, retry: () => restore(visit, true) }
    if (visit.kind === 'diff') {
      pane.open({
        ...action, root: visit.root, path, repositoryPath: visit.repositoryPath, scope: visit.scope,
        tab: navigation.destination?.tab, bookmark: navigation.destination?.diff, filter: visit.filter,
        opened() {
          page.value = 'source'
          navigation.restored(visit, pane.group.active!.id)
        },
      })
      return
    }

    const opened = () => showFile({ visit })
    if (visit.version && root) {
      pane.open({ ...action, root, path, version: visit.version, tab: navigation.destination?.tab, opened })
    } else {
      const position = navigation.destination?.position ?? visit.position
      pane.open({
        from: 'navigation', root, path, tab: navigation.destination?.tab, opened,
        destination: position && 'center' in position && position.center ? position.center : position,
      })
    }
    return
  }

  const listBookmark = navigation.destination?.list
  const path = listBookmark?.path ?? visit.path
  function arrived() {
    showList()
    navigation.restored(visit)
  }
  if (directory.value.path === path && cursor.value === listBookmark?.cursor) return arrived()
  const child = view.value === 'list' && childOnReturn(directory.value, { root, path })
  restoreDirectory(path, child || listBookmark?.cursor || '', () => {
    arrived()
    if (listBookmark && !child) list.value?.restoreScroll(listBookmark.offset)
  })
}

function traverse(visit: Visit, delta: number) {
  remember()
  if (!navigation.traverse(visit, delta)) return false
  restore(visit)
  return true
}

function openLinkedDiff(repo?: Repository) {
  const target = linkedDiff.value
  if (!target) return
  linkedDiff.value = undefined
  if (!repo) return changes()
  if (repo.root !== target.root) {
    notices.show('position', { path: displayPath(target.root), message: 'git.error.metadata' })
    return
  }
  const pane = current.value
  const { scope, path } = target
  const { root, path: repositoryPath } = repo
  const tab = pane.group.find(tabKey({ root, scope, path }))?.source
  function open(retrying = false) {
    pane.open({
      root, repositoryPath, scope, path, from: 'navigation',
      bookmark: tab?.scope && !tab.content ? tab.bookmark : undefined,
      filter: tab?.scope && !tab.content ? tab.filter : undefined,
      failed: git.readFailed, retrying, retry: () => open(true), dismiss: changes,
      opened(foreground) { if (foreground) showFile({ from: 'changes' }) },
    })
  }
  open()
}

// Discovery can be interrupted by authentication or a retry. Only a
// successful result can tell us that the linked repository is missing.
if (linkedDiff.value) watch(git.repositories, () => {
  if (!linkedDiff.value) return
  const repo = git.repositoryFor(linkedDiff.value.root)
  if (!repo || repo.access === 'unavailable') {
    notices.show('position', { path: displayPath(linkedDiff.value.root), message: 'git.error.metadata' })
    linkedDiff.value = undefined
  } else if (repo.access === 'untrusted') changesPanel.value!.requestTrust(repo, openLinkedDiff)
  else openLinkedDiff(repo)
}, { once: true })
onLoginDismissed(() => { linkedDiff.value = undefined })

onMounted(() => {
  if (saved?.hadPausedTabs) notices.show('pauses-ended', { message: 'reader.pausesEnded' })
  if (navigation.displayed?.kind === 'file' || navigation.displayed?.kind === 'diff') {
    const group = panes[navigation.displayed.pane]!.group
    navigation.current!.tab = group.find(tabKey(navigation.displayed))?.id
  }
  if (saved && (navigation.displayed || file || link)) {
    resume(saved.browser, offset => {
      const scrolled = view.value === 'tree' && list.value?.scrollTop()
      list.value?.restoreScroll(scrolled || offset)
    })
  }
  if (visit && !navigation.displayed) restore(visit)
  else if (link === 'invalid') notices.show('position', { message: 'git.diff.invalidLink' })
  else if (file) {
    const pane = current.value
    pane.open({
      path: file.path, from: 'navigation', encoding: file.encoding, destination: file.position,
      opened() {
        props.recent.recordOpen(file.path)
        showFile({ link: { ...file, pane: pane.index } })
        locate(file.path)
      },
    })
  } else if (!visit && !linkedDiff.value) recordDirectory()

  // Give links and history priority. Only a change of visible tab triggers another automatic read.
  for (const pane of panes) {
    watch(() => {
      if (!paneVisible(pane)) return
      if (linkedDiff.value && current.value === pane) return
      return pane.group.active
    }, tab => {
      if (tab && !tab.source.content && !pane.pending) loadTab(pane, tab.source, 'resume')
    }, { immediate: true })
  }
})

// Rotating or switching moves the button to the other pane's header.
function followButton(event: MouseEvent, selector: string) {
  if (!event.detail) nextTick(() => area.value?.querySelector<HTMLButtonElement>(selector)?.focus())
}
</script>

<template>
  <main ref="browser" class="browser" :class="{ narrow: !wide, reading: page !== 'browser' }">
    <SplitterGroup direction="horizontal" class="panes">
      <SplitterPanel ref="panel" class="explorer" collapsible size-unit="px"
                     :min-size="300" :default-size="saved?.collapsed ? 0 : sidebarWidth ?? defaultSidebarWidth"
                     :style="{ flex: `0 0 ${panelWidth}` }">
        <nav v-if="wide" class="pages side-pages">
          <button :aria-current="sidebar === 'files' ? 'page' : undefined" @click="linkedDiff = undefined; sidebar = 'files'">
            <Files :size="17" />{{ t('files.title') }}
          </button>
          <button :aria-current="sidebar === 'search' ? 'page' : undefined" @click="search()">
            <Search :size="17" />{{ t('search.title') }}
          </button>
          <button :aria-current="sidebar === 'changes' ? 'page' : undefined" @click="sidebar = 'changes'">
            <GitBranch :size="17" />{{ t('git.changes') }}
          </button>
        </nav>
        <div class="side-content">
          <div class="file-panel" :class="{ concealed: sidebar !== 'files' }">
            <PathBar :key="wide ? 'sidebar' : 'page'" :location="directory" :busy="reading.size > 0"
                     :watching="isWatching({ kind: 'directory', root, path: listing.path })"
                     :tree="view === 'tree'" @collapse="fold('')" @navigate="browse" @cancel="cancel">
              <RefreshFailure v-if="listing.refreshError" :error="listing.refreshError" :root="!listing.path"
                              @retry="retryRefresh(listing.path)" />
              <FileOptions />
            </PathBar>
            <DirectoryList ref="list" :directory="directory" :cursor="cursor" :file-mark="git.fileMark" @move-cursor="moveCursor"
                           :revealed-path="revealedPath" :opening="openingPaths" :can-split="!!source"
                           :reading="reading" :branches="branches"
                           @navigate="browse" @collapse="fold" @retry-refresh="retryRefresh" @open="openFile"
                           @search="search('content', $event)" />
          </div>
          <SearchPanel v-if="searchOpened" ref="searchPanel" :class="{ concealed: sidebar !== 'search' }"
                       :root="root" :initial="saved?.search" @open="openResult" />
          <ChangesPanel ref="changesPanel" :class="{ concealed: sidebar !== 'changes' }" :git="git"
                        :initial="saved?.repository" :visible="changesVisible" @open="openChange" />
        </div>
      </SplitterPanel>
      <SplitterResizeHandle class="grip" :disabled="!wide" :aria-label="t('workspace.resizeSidebar')"
                            @dragging="dragSidebar" @keydown.left.right.end="resizeSidebarByKey"
                            @keydown.enter.capture.prevent="toggleSidebar" />
      <SplitterPanel class="reader" :min-size="44">
        <header v-if="!wide && page === 'recent'" class="reader-top">
          <button class="toolbar-button" :aria-label="t('common.back')" @click="back()"><ArrowLeft :size="19" /></button>
          <h2>{{ t('recent.files.title') }}</h2>
          <HistoryActions v-model="managing" :recent="recent" @cancel="manageRecent" />
          <button v-if="source" class="toolbar-button" :title="t('workspace.resumeReading')"
                  :aria-label="t('workspace.resumeReading')" @click="leavePage(); page = 'source'">
            <BookOpen :size="19" />
          </button>
        </header>
        <RecentFiles v-if="!wide" v-bind="recentList" @open="openRecent" @cancel="cancelRecent" />

        <!-- Apply visibility before child mounted hooks measure the editor width. -->
        <div ref="area" class="reading-area" :class="{ hidden: !readingVisible }">
          <SplitterGroup :direction="direction" @layout="sizes => ratio = sizes[0]">
            <template v-for="pane in panes" :key="pane.index">
              <SplitterResizeHandle v-if="pane.index" v-show="split" :disabled="!split || !readingVisible"
                                    class="divider" :aria-label="t('workspace.resizePanes')" />
              <SplitterPanel class="reading-panel" :default-size="pane.index ? undefined : saved?.ratio"
                             :class="{ hidden: !split && current !== pane }" :min-size="28">
                <ReadingPane v-if="paneVisible(pane)" ref="readers" :index="pane.index"
                             :root="root" :actual-folder="git.actualFolder.value" :group="pane.group" :other-tabs="other(pane).group.tabs"
                             :wide="wide" :split="split" :current="current === pane" :tools="tools"
                             :loading="!!pane.pending" :git-access="gitAccess"
                             :target="destinations[pane.index]?.file === pane.group.active?.source ? destinations[pane.index] : undefined"
                             @resume="(page, scan) => loadTab(pane, page, 'resume', scan)"
                             @open="(page, choice) => openSource(pane, page, choice)"
                             @review="(page, entry) => reviewChange(pane, page, entry)"
                             @refresh="refreshTab" @cancel-refresh="cancelRefresh" @retry="retryTab"
                             @encoding="selectEncoding(pane, $event)"
                             @expand="(file, range) => expandContext(pane, file, range)"
                             @toggle-whitespace="toggleWhitespace(pane, $event)"
                             @activate="activate(pane)" @select="selectTab(pane, $event)"
                             @close="(tab, mode) => closeTab(pane, tab, mode)" @locate="locateSource"
                             @jump="(before, after) => jumped(pane, before, after)" @split="compareFile(pane, $event)">
                  <template v-if="pane === first" #start>
                    <button v-if="wide" class="toolbar-button" :title="t('workspace.toggleSidebar')"
                            :aria-label="t('workspace.toggleSidebar')" @click="toggleSidebar">
                      <PanelLeft :size="18" />
                    </button>
                    <button v-else class="toolbar-button" :aria-label="t('common.back')" @click="back()">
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
                      <PopoverTrigger class="toolbar-button" :title="t('recent.files.title')"
                                      :aria-label="t('recent.files.title')">
                        <History :size="18" />
                      </PopoverTrigger>
                      <PopoverPortal>
                        <PopoverContent class="workspace-popover recent-popover" align="end" :side-offset="4"
                                        :collision-padding="8" :aria-label="t('recent.files.title')">
                          <header class="reader-top density-aware">
                            <h2>{{ t('recent.files.title') }}</h2>
                            <HistoryActions v-model="managing" :recent="recent" @cancel="cancelRecent" />
                          </header>
                          <RecentFiles v-bind="recentList" @open="openRecent" @cancel="cancelRecent" />
                        </PopoverContent>
                      </PopoverPortal>
                    </PopoverRoot>
                    <button v-else-if="pane === topRight" class="toolbar-button" :title="t('recent.files.title')"
                            :aria-label="t('recent.files.title')" @click="showRecent">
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

    <Teleport defer to="#page-notices">
      <div v-for="{ pane, request, dismiss } in visibleOpenings" :key="pane.index" class="notice-card opening" role="status"
           :class="{ delayed: !request.retrying }">
        <LoaderCircle class="shrink-0 animate-spin" :size="18" />
        <bdi>{{ readingPath(request) }}</bdi>
        <span v-if="request.scope || request.version" class="diff-scope">{{ tabLabel(request, t) }}</span>
        <button class="notice-close" :aria-label="t('files.stopLoading')" @click="dismiss"><X :size="18" /></button>
      </div>
    </Teleport>
    <nav v-if="!wide" class="pages">
      <button :aria-current="page === 'browser' && sidebar === 'files' ? 'page' : undefined" @click="files()">
        <Files :size="19" />{{ t('files.title') }}
      </button>
      <button :aria-current="page !== 'browser' ? 'page' : undefined" @click="read">
        <BookOpen :size="19" />{{ t('workspace.reading') }}
      </button>
      <button :aria-current="searchVisible ? 'page' : undefined" @click="search()">
        <Search :size="19" />{{ t('search.title') }}
      </button>
      <button :aria-current="changesVisible ? 'page' : undefined" @click="changes">
        <GitBranch :size="19" />{{ t('git.changes') }}
      </button>
    </nav>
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

.grip::before {
  content: '';
  display: block;
  height: 100%;
  background: var(--accent);
  opacity: 0;
  transition: opacity 100ms ease-out;
}

.grip:hover::before {
  opacity: 1;
  transition-delay: 300ms;
}

.grip:focus-visible::before, .grip[data-state="drag"]::before {
  opacity: 1;
  transition: none;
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

.side-content {
  position: relative;
  flex: 1;
  min-height: 0;
}

.file-panel {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
}

.side-content > .concealed { visibility: hidden; }

.file-panel > .path-bar, .reader-top {
  min-height: var(--workspace-bar-height);
}

.file-panel > .path-bar {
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

.opening {
  gap: 8px;
  align-self: center;
}

.opening.delayed {
  animation: show-opening 60ms 120ms backwards;
}

@keyframes show-opening {
  from { visibility: hidden; opacity: 0; }
}

.pages {
  display: flex;
  min-height: var(--page-nav-height);
  border-top: 1px solid var(--border);
}

.pages button {
  flex: 1;
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  color: var(--muted);
  font-size: 14px;
  font-weight: 550;
}

.pages [aria-current] {
  color: var(--accent);
  background: var(--soft);
}

.narrow .pages button { flex-basis: auto; gap: 6px; }

@container (width < 370px) {
  .narrow .pages button { gap: 4px; font-size: 13px; }
}

.side-pages {
  border-top: 0;
  border-bottom: 1px solid var(--border);
  min-height: var(--workspace-bar-height);
  background: var(--page);
}

.side-pages button + button { border-left: 1px solid var(--border); }
.side-pages [aria-current] {
  background: var(--surface);
  box-shadow: inset 0 2px var(--accent);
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
