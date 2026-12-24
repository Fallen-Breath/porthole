<script setup lang="ts">
import { ArrowRight, FolderOpen, X } from '@lucide/vue'
import { DialogClose, DialogOverlay, DialogPortal, DialogTitle } from 'reka-ui'
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useNotices } from '../notices'
import NoticeStack from '../notices/NoticeStack.vue'
import { DialogContent } from '../overlays'
import DirectoryList from './DirectoryList.vue'
import PathBar from './PathBar.vue'
import {
  absolutePath, childOnReturn, directoryNotice, displayPath, rootLocation,
  type Directory, type Location,
} from './directory'
import { useDirectoryReader } from './directoryRequests'

const props = defineProps<{ root?: string }>()
const emit = defineEmits<{ open: [directory: Directory] }>()
const { t } = useI18n()
const input = useTemplateRef('input')
const list = useTemplateRef('list')
const draft = ref(props.root ?? '')
const previewParent = ref('')
const notices = useNotices()
const cursor = ref('')
const directory = shallowRef<Directory>()
// Match the typed parent even if the server simplified "." or "..".
const loadedPath = ref('')
const { pending, reading, failure, read, retry, cancel } = useDirectoryReader((dir, action) => {
  if (action === 'open') return emit('open', dir)
  if (action !== 'preview') {
    if (action !== 'refresh') cursor.value = childOnReturn(directory.value, dir)
    draft.value = absolutePath(dir)
  }
  loadedPath.value = action === 'preview' ? previewParent.value : draft.value
  directory.value = dir
})
const current = computed(() => {
  if (directory.value) return directory.value
  return rootLocation(previewParent.value || (draft.value.startsWith('/') ? draft.value : props.root ?? ''))
})
const previewReady = computed(() => !!directory.value && previewParent.value === loadedPath.value)
const prefix = computed<string>((previous = '') => {
  // Ending the preview must not reveal sibling folders while the target is loading.
  if (pending.value) return previous
  return previewReady.value ? draft.value.slice(draft.value.lastIndexOf('/') + 1) : ''
})

// Changing just the last segment leaves the timer or in-flight read alone.
watch(previewParent, (parent, _, onCleanup) => {
  if (!parent || previewReady.value) return
  const timer = setTimeout(() => read(rootLocation(parent), 'preview'), 150)
  onCleanup(() => clearTimeout(timer))
})

// Reveal the chosen name on long paths without moving the cursor during manual edits.
watch([input, draft], ([field]) => {
  if (field && field !== document.activeElement) field.scrollLeft = field.scrollWidth
}, { flush: 'post' })

// Keep the list mounted while a typed path is pending, so cancelling preserves its position.
watch(failure, failed => {
  notices.close('directory')
  if (!failed) return
  if (failed.action === 'initial') draft.value = failed.target.root
  if (!directory.value) return
  if (failed.action === 'preview') {
    notices.show('directory', { ...directoryNotice(failed), path: displayPath(failed.target.root) })
    return
  }
  if ((failed.action === 'input' || failed.action === 'open') && absolutePath(failed.target) !== absolutePath(directory.value)) {
    directory.value = undefined
    return
  }
  notices.show('directory', { ...directoryNotice(failed), retry })
})

function edit(value: string) {
  draft.value = value
  cursor.value = ''
  const parent = value.startsWith('/') ? rootLocation(value.slice(0, value.lastIndexOf('/') + 1)).root : ''
  if (!parent || parent !== previewParent.value) cancel()
  previewParent.value = parent
}

function go(action: 'input' | 'open') {
  if (!draft.value) return
  previewParent.value = ''
  input.value?.blur()
  read(rootLocation(draft.value), action)
}

function navigate(target: Location, action?: 'up' | 'refresh') {
  previewParent.value = ''
  draft.value = absolutePath(target)
  if (!target.root) return read(target, 'initial')
  read(target, action === 'refresh' && !directory.value ? 'navigate' : action)
}

function stop() {
  const preview = pending.value?.action === 'preview'
  cancel()
  if (!preview) draft.value = absolutePath(current.value)
  previewParent.value = ''
}

function focusList(event: KeyboardEvent) {
  if (event.isComposing || (previewParent.value && !previewReady.value)) return
  event.preventDefault()
  list.value?.focus(true)
}

function focusPath(event: Event) {
  if (window.matchMedia('(pointer: fine)').matches) {
    event.preventDefault()
    input.value?.focus()
    input.value?.select()
  }
}

read(current.value, props.root ? 'navigate' : 'initial')
</script>

<template>
  <DialogPortal>
    <DialogOverlay class="dialog-overlay" />
    <DialogContent class="dialog picker" :aria-describedby="undefined" @open-auto-focus="focusPath">
      <div class="picker-title">
        <DialogTitle>{{ t('files.picker.title') }}</DialogTitle>
        <DialogClose class="toolbar-button" :aria-label="t('common.close')"><X :size="20" /></DialogClose>
      </div>
      <form class="path-field" @submit.prevent="go('open')">
        <FolderOpen :size="19" class="shrink-0" />
        <input ref="input" :value="displayPath(draft)"
               :placeholder="t('files.picker.absolutePath')" :aria-label="t('files.picker.absolutePath')"
               enterkeyhint="go" autocomplete="off" autocapitalize="off" autocorrect="off" :spellcheck="false"
               :aria-invalid="!!failure && !directory" @input="edit(($event.target as HTMLInputElement).value)"
               @keydown.down.exact="focusList">
        <button type="button" class="toolbar-button" :title="t('common.go')" :aria-label="t('common.go')" :disabled="!draft"
                @click="go('input')">
          <ArrowRight :size="19" />
        </button>
      </form>
      <PathBar :location="current" picker :busy="!!pending" @navigate="navigate" @cancel="stop" />
      <div v-if="directory" class="relative flex min-h-0 flex-1 flex-col">
        <DirectoryList ref="list" :directory="directory" :cursor="cursor" :reading="reading"
                       :folder-prefix="prefix" @navigate="navigate" @move-cursor="cursor = $event" />
        <NoticeStack local />
      </div>
      <div v-else-if="failure" class="folder-error" role="alert">
        {{ t('files.error.' + failure.error) }}
        <button @click="retry">{{ t('common.retry') }}</button>
      </div>
      <div v-else class="flex-1" />
      <footer>
        <DialogClose class="secondary-button">{{ t('common.cancel') }}</DialogClose>
        <button class="primary-button" :disabled="!draft" @click="go('open')">
          {{ t('files.picker.openHere') }}
        </button>
      </footer>
    </DialogContent>
  </DialogPortal>
</template>

<style scoped>
.picker {
  display: flex;
  flex-direction: column;
  width: min(540px, 100% - 28px);
  height: min(610px, 100% - 36px);
}

@media (min-width: 760px) {
  .picker {
    width: clamp(680px, 70vw, 1080px);
    height: min(100% - 36px, max(610px, 88%));
  }
}

.picker-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 9px 6px 20px;
  font-weight: 680;
  font-size: 20px;
}

.path-field {
  display: flex;
  align-items: center;
  margin: 0 16px 4px;
  padding-left: 12px;
  gap: 10px;
  color: var(--muted);
  border: 1px solid var(--input-border);
  border-radius: 10px;
}

.path-field:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 14%, transparent);
}

input {
  min-width: 0;
  flex: 1;
  color: var(--ink);
  outline: none;
  font: 16px ui-monospace, monospace;
  height: var(--control-size);
}

.folder-error {
  flex: 1;
  justify-content: center;
}

footer {
  display: flex;
  flex-shrink: 0;
  justify-content: end;
  gap: 10px;
  padding: 10px 16px;
  border-top: 1px solid var(--border);
  --action-height: var(--control-size);
  --action-gap: 0;
}

footer button {
  width: auto;
  padding: 0 17px;
  font-size: 15px;
  white-space: nowrap;
}

@media (max-width: 360px) {
  footer button {
    padding-inline: 12px;
    font-size: 14px;
  }
}

@media (max-height: 480px) {
  .picker {
    height: 100%;
    border-radius: 0;
  }
  .picker-title {
    padding-block: 3px;
  }
  footer { padding-block: 6px; }
}
</style>
