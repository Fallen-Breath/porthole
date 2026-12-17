<script setup lang="ts">
import { ArrowLeft, Check, ChevronDown, Ellipsis, Pin, Settings2 } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FileActionPanel from '../files/FileActionPanel.vue'
import { displayPath } from '../files/directory'
import { actionAnchor, fileIcon } from '../files/display'
import { showTabBar, tabLimit, type ReadingTab } from './tabs'

const props = defineProps<{ tabs: ReadingTab[]; active: ReadingTab; wide: boolean }>()
const emit = defineEmits<{
  select: [tab: ReadingTab]
  limit: [limit: number]
  menu: [tab: ReadingTab, event: MouseEvent | KeyboardEvent]
}>()
defineSlots<{ default(props: { tab: ReadingTab; dismiss: () => void }): unknown }>()

const { t } = useI18n()
const path = computed(() => props.active.source.path)
const rows = computed(() => props.tabs.map(tab => {
  const path = displayPath(tab.source.path)
  const start = path.lastIndexOf('/') + 1
  return { tab, path, directory: path.slice(0, start), name: path.slice(start) }
}))
const list = useTemplateRef('list')
const back = useTemplateRef('back')
const expanded = ref(false)
const editing = ref(false)
const draft = ref('')
const menu = shallowRef<{ tab: ReadingTab; anchor?: DOMRect }>()
const inline = computed(() => menu.value && !menu.value.anchor ? menu.value.tab : undefined)

function toggle(open: boolean) {
  expanded.value = open
  editing.value = false
  menu.value = undefined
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

function titleMenu(event: MouseEvent | KeyboardEvent) {
  if (!props.wide) return
  event.preventDefault()
  toggle(false)
  emit('menu', props.active, event)
}

function manage(tab: ReadingTab, event: MouseEvent | KeyboardEvent) {
  const anchor = props.wide ? actionAnchor(event) : undefined
  menu.value = { tab, anchor }
  if (!anchor) nextTick(() => back.value?.focus())
}

function dismiss() {
  const tab = menu.value?.tab
  menu.value = undefined
  nextTick(() => focusTab(tab && props.tabs.includes(tab) ? tab : props.active))
}

// A pending file can finish opening and evict the menu's target.
watch(() => props.tabs, tabs => {
  if (menu.value && !tabs.includes(menu.value.tab)) dismiss()
})

function escape(event: KeyboardEvent) {
  if (!inline.value) return
  event.preventDefault()
  dismiss()
}

function toggleLimit() {
  draft.value = String(tabLimit.value || '')
  editing.value = !editing.value
}

function applyLimit() {
  emit('limit', Number(draft.value))
  editing.value = false
  nextTick(() => focusTab(props.active))
}
</script>

<template>
  <PopoverRoot :open="expanded" @update:open="toggle">
    <PopoverTrigger class="source-name" :title="t('openFiles')" :aria-label="t('openFiles') + ' ' + displayPath(path)"
                    @contextmenu="titleMenu" @keydown.shift.f10="titleMenu" @keydown.context-menu="titleMenu">
      <span>
        <bdi>{{ displayPath(path.slice(path.lastIndexOf('/') + 1)) }}</bdi>
        <small v-if="path.includes('/')"><bdi>{{ displayPath(path.slice(0, path.lastIndexOf('/'))) }}</bdi></small>
      </span>
      <ChevronDown class="shrink-0" :size="16" />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent class="workspace-popover open-files density-aware" align="start" :side-offset="4"
                      :collision-padding="8" :aria-label="t('openFiles')"
                      @open-auto-focus.prevent="focusActive" @escape-key-down="escape">
        <template v-if="inline">
          <header class="action-title">
            <button ref="back" class="toolbar-button" :aria-label="t('back')" @click="dismiss">
              <ArrowLeft :size="18" />
            </button>
            <h2><bdi>{{ displayPath(inline.source.path) }}</bdi></h2>
          </header>
          <slot :tab="inline" :dismiss="dismiss" />
        </template>
        <template v-else>
          <header>
            <h2>{{ t('openFiles') }} <span>{{ tabs.length }}</span></h2>
            <label v-if="wide"><input v-model="showTabBar" type="checkbox">{{ t('showTabBar') }}</label>
            <button class="toolbar-button" :title="t('tabLimit')" :aria-label="t('tabLimit')"
                    :aria-expanded="editing" @click="toggleLimit">
              <Settings2 :size="18" />
            </button>
          </header>
          <form v-if="editing" @submit.prevent="applyLimit">
            <label>{{ t('tabLimit') }}
              <input v-model="draft" inputmode="numeric" pattern="[1-9][0-9]*" :placeholder="t('noLimit')">
            </label>
            <button class="toolbar-button" :title="t('apply')" :aria-label="t('apply')"
                    :disabled="!Number.isSafeInteger(Number(draft))">
              <Check :size="18" />
            </button>
          </form>
        </template>
        <ul v-show="!inline" ref="list">
          <li v-for="({ tab, path, directory, name }, index) in rows" :key="tab.source.path"
              :class="{ current: tab === active, managing: menu?.tab === tab }"
              @contextmenu.prevent="manage(tab, $event)" @keydown="keydown($event, tab, index)">
            <button class="item" :aria-current="tab === active || undefined" :aria-label="path"
                    :aria-description="tab.pinned ? t('pinned') : undefined" @click="toggle(false); emit('select', tab)">
              <component :is="tab.pinned ? Pin : fileIcon(tab.source.path)" :class="{ pin: tab.pinned }" :size="17" />
              <bdi><span>{{ directory }}</span>{{ name }}</bdi>
              <Check v-if="tab === active" :size="17" />
            </button>
            <button class="toolbar-button" :aria-label="t('tabActions') + ' ' + path"
                    :title="t('tabActions')" @click="manage(tab, $event)">
              <Ellipsis :size="18" />
            </button>
          </li>
        </ul>
        <FileActionPanel v-if="menu?.anchor" :name="menu.tab.source.path" :anchor="menu.anchor" @close="menu = undefined">
          <slot :tab="menu.tab" :dismiss="dismiss" />
        </FileActionPanel>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style scoped>
.source-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: var(--control-size);
  padding-inline: var(--control-padding);
  text-align: left;
  font-size: 15px;
  font-weight: 630;
  line-height: 1.25;
  border-radius: 8px;
}

.source-name span { min-width: 0; }

.source-name bdi {
  display: block;
  white-space: pre;
  text-overflow: ellipsis;
  overflow: hidden;
}

.source-name small {
  display: block;
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
}

.open-files {
  font-size: 14px;
  overflow-y: auto;
  padding: 4px 6px 6px;
  border-radius: 15px;
}

header, form, label, li, .item {
  display: flex;
  align-items: center;
  min-height: var(--control-size);
}

header, form {
  padding-left: 10px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border);
}

h2 {
  flex: 1;
  min-width: 0;
  font-size: 15px;
  font-weight: 650;
}

h2 span {
  margin-left: 4px;
  font-size: 14px;
  font-weight: 500;
  color: var(--muted);
}

.action-title { padding-left: 0; }
.action-title bdi {
  display: block;
  padding-block: 6px;
  overflow-wrap: anywhere;
  max-height: 22dvh;
  overflow-y: auto;
  white-space: pre-wrap;
}

label { gap: 8px; color: var(--muted); }
header label { cursor: pointer; margin-right: 10px; }
input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--accent); }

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

.item bdi {
  flex: 1;
  font-size: 15px;
  font-weight: 450;
  line-height: 1.42;
  text-align: left;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--ink);
}

.item bdi span { font-weight: 400; color: var(--muted); }
.item .pin, .current .item bdi, .current .item bdi span, .current .toolbar-button { color: var(--accent); }
.current bdi { font-weight: 650; }

.current, .source-name[data-state="open"], header [aria-expanded="true"] {
  color: var(--accent);
  background: var(--selected);
}

.open-files button:focus-visible { outline-offset: -2px; }
li.managing:not(.current) { background: var(--soft); }

@media (hover: hover) {
  .source-name:hover, li:not(.current):hover { background: var(--soft); }
  li .toolbar-button:hover { background: var(--border); }
}

form {
  justify-content: space-between;
  padding-block: 2px 6px;
}

form input {
  width: 6em;
  padding: 3px 8px;
  border-radius: 7px;
  border: 1px solid var(--input-border);
  font-size: 16px;
  outline-color: var(--accent);
}

form button { color: var(--accent); }
form button:disabled { color: var(--muted); cursor: default; }
</style>
