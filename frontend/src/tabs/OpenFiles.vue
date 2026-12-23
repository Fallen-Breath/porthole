<script setup lang="ts">
import { ArrowLeft, ChevronDown, Ellipsis, Settings2, X } from '@lucide/vue'
import { PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FileActionPanel from '../files/FileActionPanel.vue'
import { displayPath } from '../files/directory'
import { actionAnchor } from '../files/display'
import { PopoverContent } from '../overlays'
import { pausedChange, tabLabel, tabPath } from '../reader/reader'
import TabIcon from './TabIcon.vue'
import TabSettings from './TabSettings.vue'
import { tabKey, type ReadingTab } from './tabs'

const props = defineProps<{ root: string; tabs: ReadingTab[]; active: ReadingTab; wide: boolean }>()
const emit = defineEmits<{
  select: [tab: ReadingTab]
  close: [tab: ReadingTab]
  limit: [limit: number]
}>()
defineSlots<{ default(props: { tab: ReadingTab; dismiss: () => void; close: () => void }): unknown }>()

const { t, locale } = useI18n()
const rows = computed(() => props.tabs.map(tab => {
  const { source } = tab
  const path = displayPath(tabPath(source, props.root))
  const start = path.lastIndexOf('/') + 1
  const missing = !source.scope && source.refreshError === 'notFound'
  const scope = [tabLabel(source, t), source.paused && t('reader.paused')].filter(Boolean).join(' ')
  const change = pausedChange(source, t)
  let modified: string | undefined
  if (source.paused && source.content &&
      props.tabs.some(other => other !== tab && other.source.paused && tabKey(other.source) === tabKey(source))) {
    const time = source.scope ? source.updated : 'modified' in source.content ? source.content.modified : undefined
    if (time !== undefined) modified = new Date(time).toLocaleTimeString(locale.value)
  }
  return {
    tab, scope, change, modified, missing, directory: path.slice(0, start), name: path.slice(start),
    path: [path, scope, change, modified].filter(Boolean).join(' '),
  }
}))
const list = useTemplateRef('list')
const back = useTemplateRef('back')
const expanded = ref(false)
const editing = ref(false)
const menu = shallowRef<{ tab: ReadingTab; anchor?: DOMRect }>()
const activeName = computed(() => rows.value.find(row => row.tab === props.active)?.path)
const inline = computed(() => {
  const target = menu.value
  if (target && !target.anchor) return rows.value.find(row => row.tab === target.tab)
})

function toggle(open: boolean) {
  expanded.value = open
  editing.value = false
  menu.value = undefined
}

function close() {
  toggle(false)
}

function focusTab(tab: ReadingTab) {
  const row = list.value?.children[props.tabs.indexOf(tab)]
  row?.querySelector('button')?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: 'nearest' })
}

function focusActive() {
  // Reka measures the available height after open-auto-focus.
  requestAnimationFrame(() => focusTab(props.active))
}

function keydown(event: KeyboardEvent, tab: ReadingTab, index: number) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  switch (event.key) {
    case 'ContextMenu':
    case 'F10':
      if (event.key === 'F10' && !event.shiftKey) return
      event.preventDefault()
      manage(tab, event)
      return
    case 'ArrowUp': index--; break
    case 'ArrowDown': index++; break
    case 'Home': index = 0; break
    case 'End': index = props.tabs.length - 1; break
    default: return
  }
  event.preventDefault()
  const next = props.tabs[index]
  if (next) focusTab(next)
}

function manage(tab: ReadingTab, event: MouseEvent | KeyboardEvent) {
  const anchor = props.wide ? actionAnchor(event) : undefined
  menu.value = { tab, anchor }
  if (!anchor) nextTick(() => back.value?.focus())
}

function dismiss() {
  const tab = menu.value?.tab
  editing.value = false
  menu.value = undefined
  nextTick(() => focusTab(tab && props.tabs.includes(tab) ? tab : props.active))
}

// A pending file can finish opening and evict the menu's target.
watch(() => props.tabs, tabs => {
  if (menu.value && !tabs.includes(menu.value.tab)) dismiss()
})

async function closeTab(tab: ReadingTab, index: number) {
  emit('close', tab)
  await nextTick()
  const next = props.tabs[index] ?? props.tabs.at(-1)
  if (next) focusTab(next)
}

function escape(event: KeyboardEvent) {
  if (!inline.value && !editing.value) return
  event.preventDefault()
  dismiss()
}
</script>

<template>
  <PopoverRoot :open="expanded" @update:open="toggle">
    <PopoverTrigger class="toolbar-button" :title="t('tabs.openFiles')"
                    :aria-label="t('tabs.openFiles') + ' ' + activeName">
      <ChevronDown :size="18" />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent class="workspace-popover open-files density-aware" :class="{ wide }" align="start" :side-offset="4"
                      :collision-padding="8" :aria-label="t(editing ? 'tabs.settings.title' : 'tabs.openFiles')"
                      @open-auto-focus.prevent="focusActive" @escape-key-down="escape">
        <template v-if="inline">
          <header class="action-title">
            <button ref="back" class="toolbar-button" :aria-label="t('common.back')" @click="dismiss">
              <ArrowLeft :size="18" />
            </button>
            <h2>
              <bdi>{{ inline.directory }}{{ inline.name }}</bdi>
              <span v-if="inline.scope" class="diff-scope">{{ inline.scope }}</span>
            </h2>
          </header>
          <slot :tab="inline.tab" :dismiss="dismiss" :close="close" />
        </template>
        <TabSettings v-else-if="editing" @limit="emit('limit', $event)" @back="dismiss" />
        <header v-else>
          <h2>{{ t('tabs.openFiles') }} <span class="count">{{ tabs.length }}</span></h2>
          <button class="toolbar-button" :title="t('tabs.settings.title')" :aria-label="t('tabs.settings.title')"
                  @click="editing = true">
            <Settings2 :size="18" />
          </button>
        </header>
        <ul v-show="!inline && !editing" ref="list">
          <li v-for="({ tab, path, directory, name, scope, change, modified, missing }, index) in rows" :key="tab.id"
              :class="{ current: tab === active, managing: menu?.tab === tab }"
              @contextmenu.prevent="manage(tab, $event)" @keydown="keydown($event, tab, index)">
            <button class="item" :aria-current="tab === active || undefined"
                    :aria-label="missing ? path + ' ' + t('reader.error.notFound') : path"
                    :aria-description="tab.pinned ? t('tabs.pinned') : undefined" :aria-busy="tab.refreshing"
                    @click="toggle(false); emit('select', tab)">
              <TabIcon :tab="tab" :size="17" />
              <span class="description">
                <bdi><span class="directory">{{ directory }}</span><span :class="{ 'line-through': missing }">{{ name }}</span></bdi>
                <span v-if="scope" class="scope">
                  <span>{{ scope }}</span>
                  <time v-if="modified">{{ modified }}</time>
                  <span v-if="change" class="text-(--warning)">{{ change }}</span>
                </span>
              </span>
            </button>
            <button class="toolbar-button" :aria-label="t('tabs.actions') + ' ' + path"
                    :title="t('tabs.actions')" @click="manage(tab, $event)">
              <Ellipsis :size="18" />
            </button>
            <button class="toolbar-button" :aria-label="t('tabs.close') + ' ' + path"
                    :title="t('tabs.close')" @click="closeTab(tab, index)">
              <X :size="16" />
            </button>
          </li>
        </ul>
        <FileActionPanel v-if="menu?.anchor" :name="tabPath(menu.tab.source, root)" :label="tabLabel(menu.tab.source, t)"
                         :anchor="menu.anchor" @close="menu = undefined">
          <slot :tab="menu.tab" :dismiss="dismiss" :close="close" />
        </FileActionPanel>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style scoped>
:global(.open-files) {
  font-size: 15px;
  overflow-y: auto;
}

:global(.open-files.wide) { font-size: 14px; }
.wide li, .wide ul { min-height: var(--control-size); }
.wide li { border-radius: 7px; }
.wide .item { padding-block: 4px; }

header, li, .item {
  display: flex;
  align-items: center;
  min-height: var(--control-size);
}

header {
  padding-left: 10px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border);
}

h2 {
  flex: 1;
  min-width: 0;
  font-weight: 650;
}

.count {
  margin-left: 4px;
  font-size: 14px;
  font-weight: 500;
  color: var(--muted);
}

.action-title { padding-left: 0; }
.action-title h2 {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  padding-right: 8px;
}
.action-title bdi {
  min-width: 0;
  display: block;
  padding-block: 6px;
  overflow-wrap: anywhere;
  max-height: 22dvh;
  overflow-y: auto;
  white-space: pre-wrap;
}

ul {
  min-height: calc(var(--control-size) + 4px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

li {
  min-height: calc(var(--control-size) + 4px);
  border-radius: 9px;
  color: var(--muted);
}

.item {
  flex: 1;
  min-width: 0;
  align-self: stretch;
  gap: 10px;
  padding: var(--control-padding) 3px var(--control-padding) 10px;
}

.item svg { flex: none; }

.description, .scope {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 8px;
}

.description { min-width: 0; flex: 1; text-align: left; }
.scope { font-size: 12px; }
.scope time { font-variant-numeric: tabular-nums; }

.item bdi {
  flex: auto;
  font-weight: 450;
  line-height: 1.42;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--ink);
}

.item .directory { font-weight: 400; color: var(--muted); }
.item .pin, .current .item bdi, .current .item .directory { color: var(--accent); }
.current bdi { font-weight: 650; }

.current, .toolbar-button[data-state="open"] {
  color: var(--accent);
  background: var(--selected);
}

li.managing:not(.current) { background: var(--soft); }

@media (hover: hover) {
  li:not(.current):hover { background: var(--soft); }
  li .toolbar-button:hover { background: var(--border); }
}
</style>
