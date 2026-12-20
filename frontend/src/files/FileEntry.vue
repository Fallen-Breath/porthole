<script setup lang="ts">
import { ArrowRight, ChevronRight, Ellipsis, Link2, LoaderCircle, LockKeyhole, Repeat, TriangleAlert } from '@lucide/vue'
import { TooltipContent, TooltipPortal, TooltipRoot, TooltipTrigger } from 'reka-ui'
import { computed, ref, useTemplateRef, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath, isFolder, missingLinkTarget } from './directory'
import { actionAnchor, fileIcon, formatSize, modifiedDate } from './display'
import { showHidden } from './listing'
import RefreshFailure from './RefreshFailure.vue'
import type { FileRow, Part } from './rows'

const props = defineProps<{
  row: FileRow
  tree: boolean
  selecting?: boolean
  active: boolean
  selected: string
  busy: boolean
  mark?: string
}>()
const emit = defineEmits<{
  enter: []
  select: [path: string]
  actions: [part: Part, anchor?: DOMRect]
  retryRefresh: [path: string]
}>()
const { t } = useI18n()
const item = computed(() => props.row.item)
const link = computed(() => props.row.parts[0]!.item.link)
const folder = computed(() => isFolder(item.value) && !item.value.error)
const target = computed(() => props.row.parts.find(part => part.path === props.selected) ?? props.row)
const missing = computed(() => missingLinkTarget(item.value))
const cycle = computed(() => item.value.error === 'cycle' || item.value.error === 'tooManyLinks')
const issue = computed(() => {
  if (missing.value) return t('files.link.missing')
  if (item.value.error) return t('files.error.' + item.value.error)
  const status = props.row.status
  if (status === 'incomplete' || status === 'noneShown') return t('files.status.' + status)
})
const hintOpen = ref(false)

const parts = useTemplateRef('parts')
watchPostEffect(onCleanup => {
  const label = parts.value
  if (!label || !props.active || !props.selected) return
  const segment = label.querySelector<HTMLElement>('.selected')
  if (!segment) return
  const resize = new ResizeObserver(() => {
    const left = segment.offsetLeft
    const right = left + segment.offsetWidth
    if (left < label.scrollLeft) label.scrollLeft = left
    else if (right > label.scrollLeft + label.clientWidth) label.scrollLeft = right - label.clientWidth
  })
  resize.observe(label)
  onCleanup(() => resize.disconnect())
})

function contextMenu(event: MouseEvent, part = target.value) {
  if (props.selecting) return
  const anchor = actionAnchor(event)
  if (!anchor) return
  event.preventDefault()
  emit('actions', part, anchor)
}

function scrollPath(event: Event) {
  const path = event.currentTarget as HTMLElement
  // An ellipsis can hide text even after scrolling to it, especially in RTL.
  path.classList.toggle('panned', path.scrollLeft !== 0)
}
</script>

<template>
  <div class="entry" :class="{ selecting, active, tree, folder: isFolder(item) }" :role="tree ? 'treeitem' : 'option'"
       :aria-selected="active" :aria-expanded="tree && folder ? row.expanded : undefined"
       :aria-level="tree ? row.level : undefined" :aria-posinset="row.position" :aria-setsize="row.siblings"
       :aria-busy="busy || undefined" :aria-description="issue"
       @click="emit('enter')" @contextmenu="contextMenu">
    <div class="entry-name" :style="{ '--depth': row.level - 1 }">
      <span v-if="tree" class="toggle">
        <LoaderCircle v-if="busy" :size="16" class="animate-spin" />
        <ChevronRight v-else-if="folder" :size="16" :class="{ expanded: row.expanded }" />
      </span>
      <span class="entry-icon">
        <component :is="fileIcon(item, row.expanded)" class="file-icon" :size="20" :stroke-width="1.7" />
        <Link2 v-if="link" class="link-icon" :size="15" :aria-label="t('files.link.title')" />
      </span>
      <div class="entry-text">
        <div v-if="row.parts.length > 1" ref="parts" class="parts">
          <template v-for="(part, index) in row.parts" :key="part.path">
            <span v-if="index" aria-hidden="true">/</span>
            <button tabindex="-1" class="segment" :class="{ selected: selected === part.path }"
                    @click.stop="emit('select', part.path)" @contextmenu.stop="contextMenu($event, part)">
              <bdi>{{ displayPath(part.item.name) }}</bdi>
            </button>
            <RefreshFailure v-if="part.refreshError" :error="part.refreshError"
                            @retry="emit('retryRefresh', part.path)" />
          </template>
        </div>
        <bdi v-else :title="link?.target ? displayPath(item.name) : undefined" @scroll="scrollPath">
          {{ displayPath(item.name) }}
        </bdi>
        <RefreshFailure v-if="row.parts.length === 1 && row.refreshError" :error="row.refreshError"
                        @retry="emit('retryRefresh', row.path)" />
        <small v-if="link?.target || issue" class="target">
          <ArrowRight v-if="link?.target && !missing && !cycle" :size="14" class="shrink-0"
                      :aria-label="t('files.link.target')" />
          <TooltipRoot v-if="issue" v-model:open="hintOpen">
            <TooltipTrigger class="issue" :class="{ warning: missing || !item.error }"
                            :aria-label="issue" tabindex="-1" @click.stop="hintOpen = true">
              <svg v-if="missing" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                   stroke-linecap="round" stroke-linejoin="round" stroke-width="2.25" aria-hidden="true">
                <path d="M2 12h5m5 0h10m-6-6 6 6-6 6M12 6 7 18" />
              </svg>
              <Repeat v-else-if="cycle" :size="16" />
              <LockKeyhole v-else-if="item.error === 'permissionDenied'" :size="16" />
              <TriangleAlert v-else :size="16" />
            </TooltipTrigger>
            <TooltipPortal>
              <TooltipContent class="entry-issue-hint" side="bottom" :side-offset="2" :collision-padding="6"
                              @escape-key-down.prevent="hintOpen = false">
                {{ issue }}
              </TooltipContent>
            </TooltipPortal>
          </TooltipRoot>
          <span v-if="link?.target" class="destination" :title="displayPath(link.target)" @scroll="scrollPath">
            <bdi>{{ displayPath(link.target) }}</bdi>
          </span>
        </small>
      </div>
      <button v-if="row.status === 'onlyHidden'" class="status reveal" @click.stop="showHidden = true">
        {{ t('files.options.showHidden') }}
      </button>
      <small v-else-if="row.status === 'emptyFolder'" class="status">{{ t('files.status.emptyFolder') }}</small>
      <span v-if="mark" class="git-mark" :data-kind="mark" :title="t('git.kind.' + mark)"
            role="img" :aria-label="t('git.kind.' + mark)">{{ mark === 'folder' ? '' : mark }}</span>
    </div>
    <template v-if="!selecting">
      <span class="size">{{ item.info?.kind === 'file' ? formatSize(item.info.size) : '' }}</span>
      <span class="modified">{{ item.info ? modifiedDate.format(item.info.modified) : '' }}</span>
    </template>
    <LoaderCircle v-if="busy && !tree" :size="17" class="animate-spin" />
    <button v-else-if="!selecting" class="toolbar-button" :title="t('common.moreActions')" tabindex="-1"
            :aria-label="t('common.moreActions') + ' ' + displayPath(target.item.name)" aria-haspopup="dialog"
            @click.stop="emit('actions', target, actionAnchor($event))">
      <Ellipsis :size="18" />
    </button>
    <ChevronRight v-else-if="folder" :size="17" aria-hidden="true" />
  </div>
</template>

<style scoped>
.entry {
  display: grid;
  /* Without column headings, let the size take only the space it needs. */
  grid-template-columns: var(--file-columns, minmax(0, 1fr) max-content var(--control-size));
  align-items: center;
  gap: 10px;
  padding: var(--file-padding, 0 6px 0 14px);
  font-size: 13px;
  color: var(--muted);
  position: absolute;
  inset: 0 0 auto;
  cursor: pointer;
  touch-action: manipulation;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 62%, transparent);
}

.entry-name {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.entry.tree {
  padding-left: 10px;
  border-color: transparent;
}

.tree .entry-name {
  /* Keep indentation independent of the columns appearing to the right. */
  padding-left: min(calc(var(--depth) * 12px), calc(20px + var(--depth) * 4px), 12cqi);
  gap: 8px;
}

.entry-icon, .toggle {
  position: relative;
  flex: none;
  color: var(--subtle);
}

.toggle {
  width: 16px;
}

.expanded {
  transform: rotate(90deg);
}

.link-icon {
  position: absolute;
  right: -4px;
  bottom: -4px;
  background: var(--surface);
  color: var(--accent);
  border-radius: 50%;
}

.folder .file-icon {
  color: #4489d8;
  fill: #71aff4;
}

.entry-text {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 7px;
  font-size: 15px;
  color: var(--ink);
  min-width: 0;
}

.entry-text > bdi, .status, .parts, .destination {
  display: block;
  overflow-x: auto;
  white-space: pre;
  scrollbar-width: none;
}

.status, .target, .parts span {
  color: var(--muted);
}

.status, .target {
  font-size: 13px;
  line-height: 20px;
}

.status {
  flex: none;
  max-width: 50%;
}

.target {
  display: flex;
  flex: none;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

/* Keep part of the target visible even when the name is long. */
.target:has(.destination) {
  flex: 1 0 min(50%, 6em);
}

.issue {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: var(--control-size);
  margin-inline: -4px;
  color: var(--error);
  cursor: help;
}

.issue.warning {
  color: var(--warning);
}

.issue:focus-visible {
  outline-width: 2px;
  outline-offset: -2px;
  border-radius: 6px;
}

:global(.entry-issue-hint) {
  z-index: 30;
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px solid var(--border);
  box-shadow: 0 2px 7px rgb(0 13 40 / 15%);
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  pointer-events: none;
}

/* Keep the destination name visible even after a long run of ../ components. */
.destination {
  direction: rtl;
  text-align: left;
}

.entry-text > bdi:has(+ .target):not(.panned), .destination:not(.panned) {
  text-overflow: ellipsis;
}

.parts {
  position: relative;
  display: flex;
  align-items: center;
}

.segment {
  flex: none;
  padding: 10px 3px;
}

.dense .entry-name { gap: 6px; }
.dense .entry-text { font-size: 14px; line-height: 18px; }
.dense .toggle, .dense .toggle svg { width: 14px; }
.dense .file-icon { width: 17px; height: 17px; }
.dense .link-icon { width: 12px; height: 12px; right: -3px; bottom: -3px; }
.dense .segment { padding-block: 6px; }
.dense .status, .dense .target { font-size: 12px; line-height: 18px; }

.segment.selected {
  color: var(--accent);
  font-weight: 650;
}

.reveal {
  color: var(--accent);
  min-height: var(--control-size);
}

@media (hover: hover) {
  .entry:hover { background: var(--soft); }
  .segment:hover, .reveal:hover { text-decoration: underline; }
}

.entry.active {
  background: var(--selected);
}

.modified {
  display: none;
}

@container (min-width: 680px) {
  .modified { display: block; }
}

@container (width < 480px) {
  .entry.tree {
    grid-template-columns: minmax(0, 1fr) var(--control-size);
    gap: 4px;
  }

  .tree .size { display: none; }
}

.selecting {
  grid-template-columns: minmax(0, 1fr) 20px;
  padding: 0 18px;
}

.selecting:has(.issue) {
  cursor: default;
}
</style>
