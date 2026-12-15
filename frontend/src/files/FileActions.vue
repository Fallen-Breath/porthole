<script setup lang="ts">
import { ArrowRight, Check, Copy, Download, FileText, Folder, LoaderCircle, X } from '@lucide/vue'
import { DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DirectoryEntry } from '../api/directory'
import { prepareDownload } from '../api/download'
import { session } from '../auth/session'
import { absolutePath, displayPath, type Location } from './directory'
import { isFolder, missingLinkTarget } from './display'

const props = defineProps<{ item: DirectoryEntry; location: Location }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const path = absolutePath(props.location)
const copies = [
  { key: isFolder(props.item) ? 'copyFolderName' : 'copyFileName', value: props.item.name },
  { key: 'copyAbsolute', value: path },
  { key: 'copyRelative', value: props.location.path },
]
if (props.item.link?.target) copies.push({ key: 'copyTarget', value: props.item.link.target })
const copied = ref('')
const manual = ref('')
const field = useTemplateRef('field')
const downloading = ref(false)
const failure = ref('')

async function copy(key: string, value: string) {
  copied.value = ''
  manual.value = ''
  try {
    await navigator.clipboard.writeText(value)
    copied.value = key
  } catch {
    // The Clipboard API may be unavailable on an HTTP LAN address.
    manual.value = value
    await nextTick()
    field.value?.focus()
    field.value?.select()
  }
}

watch(() => session.prompt, shown => {
  if (!shown && session.state === 'expired') downloading.value = false
})

watch([downloading, () => session.state], async ([active, state], _, onCleanup) => {
  if (!active) return
  if (state === 'expired') {
    session.prompt = true
    return
  }
  if (state !== 'authenticated' && state !== 'disabled') return
  failure.value = ''
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const { signal } = controller
  try {
    const result = await prepareDownload(props.location, signal)
    if (signal.aborted) return
    if (result === 'unauthenticated') return session.expire()
    downloading.value = false
    if (typeof result === 'string') {
      failure.value = result
      return
    }
    const link = document.createElement('a')
    link.href = result.url
    link.download = props.item.name
    link.click()
    emit('close')
  } catch (error) {
    if (!signal.aborted) throw error
  }
})
</script>

<template>
  <DialogRoot open @update:open="emit('close')">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog actions" :aria-describedby="undefined">
        <header>
          <component :is="isFolder(item) ? Folder : FileText" :size="20" class="shrink-0 text-(--accent)" />
          <DialogTitle class="min-w-0 flex-1"><bdi>{{ displayPath(item.name) }}</bdi></DialogTitle>
          <DialogClose class="toolbar-button" :aria-label="t('close')"><X :size="19" /></DialogClose>
        </header>
        <div class="details">
          <div class="paths">
            <bdi>{{ displayPath(path) }}</bdi>
            <div v-if="item.link" class="link-target">
              <ArrowRight :size="15" class="mt-0.5 shrink-0" :aria-label="t('linkTarget')" />
              <bdi>{{ item.link.target ? displayPath(item.link.target) : t('noLinkTarget') }}</bdi>
            </div>
          </div>
          <p v-if="missingLinkTarget(item)">{{ t('targetMissing') }}</p>
          <p v-else-if="item.error" class="text-(--error)">{{ t('folderError.' + item.error) }}</p>
        </div>
        <button v-for="{ key, value } in copies" :key="key" class="action" :aria-label="t(key)" @click="copy(key, value)">
          <Check v-if="copied === key" :size="17" class="text-(--accent)" />
          <Copy v-else :size="17" />
          <span>{{ t(key) }}</span>
          <span class="preview" :class="{ target: key === 'copyTarget' }" :title="displayPath(value)">
            <bdi>{{ displayPath(value) }}</bdi>
          </span>
        </button>
        <span class="sr-only" role="status">{{ copied ? t('copied') : '' }}</span>
        <div v-if="manual" class="px-3 pb-2 text-sm">
          <label>{{ t('copyFailed') }}
            <textarea ref="field" :value="manual" readonly class="mt-1 block w-full p-2 text-base bg-(--soft)" />
          </label>
        </div>
        <button v-if="item.info?.kind === 'file' && !item.error" class="action download"
                :aria-busy="downloading" @click="downloading = !downloading">
          <LoaderCircle v-if="downloading" :size="17" class="animate-spin" />
          <Download v-else :size="17" />{{ t(downloading ? 'stopLoading' : 'download') }}
        </button>
        <p v-if="failure === 'folderError.notFound' && item.link" role="alert" class="px-3 py-1 text-sm text-(--muted)">
          {{ t('targetMissing') }}
        </p>
        <p v-else-if="failure" role="alert" class="px-3 py-1 text-sm text-(--error)">{{ t(failure) }}</p>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.actions {
  width: min(420px, 100vw - 28px);
  height: fit-content;
  max-height: calc(100dvh - 28px);
  overflow-y: auto;
  padding: 8px;
  border-radius: 16px;
  overflow-wrap: anywhere;
}

header, .action {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-left: 12px;
}

header {
  font-weight: 650;
}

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

.paths {
  max-height: 30dvh;
  overflow-y: auto;
  font-family: ui-monospace, monospace;
}

.link-target {
  display: flex;
  gap: 6px;
  margin-top: 5px;
}

.details p {
  margin-top: 6px;
}

.action {
  width: 100%;
  min-height: 46px;
  padding-right: 12px;
  border-radius: 9px;
  font-size: 15px;
}

.action > :not(.preview) {
  flex: none;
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

.action:hover {
  background: var(--soft);
}

.download {
  color: var(--accent);
}
</style>
