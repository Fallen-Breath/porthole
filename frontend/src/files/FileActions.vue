<script setup lang="ts">
import {
  ArrowLeft, ArrowRight, Check, ChevronRight, Columns2, Download, ExternalLink, FileSymlink, FileText,
  Folder, FolderRoot, FolderTree, HardDrive, Link, LoaderCircle, MapPin,
} from '@lucide/vue'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DirectoryEntry } from '../api/directory'
import type { TextEncoding } from '../api/file'
import { copyText } from '../clipboard'
import { fileLink } from '../router/links'
import { absolutePath, displayPath, isFolder, missingLinkTarget, type Location } from './directory'
import { formatSize } from './display'
import { downloadFile, useDownload } from './download'
import FileActionPanel from './FileActionPanel.vue'

const props = defineProps<{
  anchor?: DOMRect
  canSplit?: boolean
  paused?: boolean
  version?: { label: string; diffLink?: string }
  item?: DirectoryEntry
  mark?: { kind: string; label: string }
  location: Location
  position?: { line: number; column: number }
  encoding?: TextEncoding
  size?: number
  bytes?: Uint8Array<ArrayBuffer>
}>()
const emit = defineEmits<{ close: []; split: [] }>()
const { t } = useI18n()
const name = props.item?.name ?? props.location.path.split('/').pop()!
const folder = props.item && isFolder(props.item)
const diskFile = computed(() => !props.version && (!props.item || (props.item.info?.kind === 'file' && !props.item.error)))
const paths = [
  { kind: folder ? 'folderName' : 'fileName', icon: folder ? Folder : FileText, value: name },
  { kind: 'absolute', icon: FolderRoot, value: absolutePath(props.location) },
  { kind: 'relative', icon: FolderTree, value: props.location.path },
]
if (props.item?.link?.target) paths.push({ kind: 'target', icon: FileSymlink, value: props.item.link.target })
const url = computed(() => props.version?.diffLink ?? (diskFile.value ? fileLink(props.location, undefined, props.encoding) : ''))
const copies = computed(() => {
  const items = paths.map(item => ({ ...item, preview: displayPath(item.value) }))
  if (props.version?.diffLink) {
    items.push({ kind: 'diffLink', icon: Link, value: url.value, preview: props.version.label })
  } else if (url.value) {
    const preview = decodeURI(url.value.replace(/\/\/.*&file=/, '//…&file='))
    items.push({ kind: 'fileLink', icon: Link, value: url.value, preview: displayPath(preview) })
  }
  if (diskFile.value && props.position) {
    items.push({
      kind: 'positionLink',
      icon: MapPin,
      value: fileLink(props.location, props.position, props.encoding),
      preview: t('reader.position', props.position),
    })
  }
  return items
})
const copied = ref('')
const manual = ref('')
const field = useTemplateRef('field')
const { downloading, downloadLabel, failure } = useDownload(props.location, () => emit('close'))
const choosing = ref(false)
const readingCopy = computed(() => choosing.value ? props.bytes : undefined)
const chooseButton = useTemplateRef('chooseButton')
const backButton = useTemplateRef('backButton')
const size = computed(() => props.size === undefined || readingCopy.value ? '' : formatSize(props.size))
const downloadAction = computed(() => {
  if (downloading.value) return downloadLabel.value
  if (readingCopy.value) return t('files.serverVersion')
  return props.bytes || props.paused ? t('files.downloadFromServer') : downloadLabel.value
})

function chooseVersion() {
  choosing.value = true
  nextTick(() => backButton.value?.focus())
}

function back() {
  choosing.value = false
  nextTick(() => chooseButton.value?.focus())
}

function save(bytes: Uint8Array<ArrayBuffer>) {
  downloadFile(name, new Blob([bytes], { type: 'application/octet-stream' }))
  emit('close')
}

async function copy(kind: string, value: string) {
  copied.value = ''
  manual.value = ''
  if (await copyText(value)) {
    if (props.anchor && !downloading.value) emit('close')
    else copied.value = kind
    return
  }
  manual.value = value
  await nextTick()
  if (!field.value) return
  field.value.focus()
  window.getSelection()?.selectAllChildren(field.value)
}
</script>

<template>
  <FileActionPanel :anchor="anchor" :name="name" :label="version?.label" :item="item"
                   :on-back="readingCopy ? back : undefined" @close="emit('close')">
    <template v-if="!readingCopy">
      <div v-if="item && (mark || item.link || item.error)" class="details">
        <p v-if="mark" class="flex items-center gap-2">
          <span class="git-mark" :data-kind="mark.kind" aria-hidden="true">{{ mark.kind === 'folder' ? '' : mark.kind }}</span>
          {{ mark.label }}
        </p>
        <div v-if="item.link" class="link-target">
          <ArrowRight :size="15" class="mt-0.5 shrink-0" :aria-label="t('files.link.target')" />
          <bdi>{{ item.link.target ? displayPath(item.link.target) : t('files.link.unavailable') }}</bdi>
        </div>
        <p v-if="missingLinkTarget(item)" class="text-(--warning)">{{ t('files.link.missing') }}</p>
        <p v-else-if="item.error" class="text-(--error)">{{ t('files.error.' + item.error) }}</p>
      </div>
      <slot />
      <button v-if="canSplit && (version || diskFile)" class="action" @click="emit('split'); emit('close')">
        <Columns2 :size="17" />{{ t('workspace.openInOtherPane') }}
      </button>
      <a v-if="url" class="action" :href="url" target="_blank" rel="noopener" @click="emit('close')">
        <ExternalLink :size="17" />{{ t('workspace.openInBrowserTab') }}
      </a>
      <p v-if="paused && url" class="px-3 py-1 text-sm text-(--muted)">{{ t('files.liveLink') }}</p>
      <h3 class="copy-title">{{ t('files.copy.title') }}</h3>
      <button v-for="{ kind, icon, value, preview } in copies" :key="kind" class="action"
              :aria-label="t('files.copy.action', { item: t('files.copy.' + kind) })"
              :title="kind === 'fileLink' || kind === 'diffLink' ? value : preview" @click="copy(kind, value)">
        <Check v-if="copied === kind" :size="17" class="text-(--accent)" />
        <component :is="icon" v-else :size="17" />
        <span>{{ t('files.copy.' + kind) }}</span>
        <span class="preview" :class="{ target: kind === 'target' }">
          <bdi>{{ preview }}</bdi>
        </span>
      </button>
      <span class="sr-only" role="status">{{ copied ? t('files.copy.copied') : '' }}</span>
      <div v-if="manual" class="manual">
        <p role="status">{{ t('files.copy.failed') }}</p>
        <pre ref="field" tabindex="0">{{ manual }}</pre>
      </div>
    </template>
    <div v-if="diskFile" class="download" :class="{ split: bytes && !readingCopy }"
         @keydown.left.exact="readingCopy && back()">
      <template v-if="readingCopy">
        <button ref="backButton" class="action back" :aria-label="t('common.back')" @click="back">
          <ArrowLeft :size="17" class="text-(--accent)" />{{ t('files.download') }}
        </button>
        <button class="action" @click="save(readingCopy)">
          <FileText :size="17" />{{ t('files.openVersion') }}
          <span class="preview">{{ formatSize(readingCopy.byteLength) }}</span>
        </button>
      </template>
      <button class="action" :aria-label="downloadAction" :aria-description="size"
              :aria-busy="downloading" @click="downloading = !downloading">
        <LoaderCircle v-if="downloading" :size="17" class="animate-spin" />
        <HardDrive v-else-if="readingCopy" :size="17" />
        <Download v-else :size="17" />{{ downloadAction }}
        <span v-if="size" class="preview">{{ size }}</span>
      </button>
      <button v-if="bytes && !readingCopy" ref="chooseButton" class="action choose"
              :aria-label="t('files.chooseDownload')" :title="t('files.chooseDownload')"
              @click="chooseVersion" @keydown.right.exact.prevent="chooseVersion">
        <ChevronRight :size="17" />
      </button>
    </div>
    <p v-if="failure === 'notFound' && item?.link" role="alert" class="px-3 py-1 text-sm text-(--warning)">
      {{ t('files.link.missing') }}
    </p>
    <p v-else-if="failure" role="alert" class="px-3 py-1 text-sm text-(--error)">{{ t('files.error.' + failure) }}</p>
  </FileActionPanel>
</template>

<style scoped>
bdi {
  white-space: pre-wrap;
}

.details {
  margin: 0 12px 6px;
  padding: 2px 0 14px;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  color: var(--muted);
}

.link-target {
  display: flex;
  gap: 6px;
  max-height: 30dvh;
  overflow-y: auto;
  font-family: ui-monospace, monospace;
}

.details > * + * {
  margin-top: 6px;
}

.action > :not(.preview) {
  flex: none;
}

.copy-title {
  margin-inline: 12px;
  padding-block: var(--control-padding) 2px;
  color: var(--muted);
  font-size: 14px;
  font-weight: 600;
}

.action + .copy-title {
  margin-top: 4px;
  border-top: 1px solid var(--border);
}

.preview {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
  font: 13px/1.5 ui-monospace, monospace;
}

.preview bdi {
  white-space: pre;
}

.preview.target {
  direction: rtl;
}

.manual {
  margin: 0 12px 6px;
  color: var(--muted);
  font-size: 13px;
}

.manual pre {
  margin-top: 6px;
  max-height: 22dvh;
  padding: 8px 10px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  border-radius: 8px;
  font: 14px/1.5 ui-monospace, monospace;
  color: var(--ink);
  background: var(--soft);
  outline: 1px solid var(--border);
  cursor: text;
  user-select: all;
  -webkit-user-select: all;
}

.download {
  color: var(--accent);
}

.download .action {
  text-align: start;
  line-height: 1.3;
}

.download .preview {
  flex: none;
  white-space: nowrap;
}

.download .back {
  color: var(--ink);
  font-weight: 600;
}

.download:not(:first-child), .back + .action {
  position: relative;
  margin-top: 5px;
}

.download:not(:first-child)::before, .back + .action::before {
  content: '';
  position: absolute;
  inset: -3px 12px auto;
  height: 1px;
  background: var(--border);
}

.download.split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max(36px, var(--control-size) + 2px);
}

/* Leave space around the divider without shrinking either button's hit area. */
.split .action {
  background-clip: padding-box;
}

.split .action:first-child {
  border-right: 3px solid transparent;
}

.split .action.choose {
  position: relative;
  justify-content: center;
  padding-inline: 0 4px;
  border-left: 4px solid transparent;
}

.choose::before {
  content: '';
  position: absolute;
  inset: 23% auto 23% -4px;
  width: 1px;
  background: var(--input-border);
}

.action-popover .preview {
  font-size: 12px;
}

.action-popover .copy-title {
  margin-inline: 8px;
  padding-inline: 2px;
  font-size: 13px;
}

.action-popover .download::before, .action-popover .back + .action::before {
  inset-inline: 8px;
}
</style>
