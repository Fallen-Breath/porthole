<script setup lang="ts">
import { ArrowRight, FolderOpen, X } from '@lucide/vue'
import { DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogTitle } from 'reka-ui'
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useNotices } from '../notices'
import NoticeStack from '../notices/NoticeStack.vue'
import DirectoryList from './DirectoryList.vue'
import PathBar from './PathBar.vue'
import {
  absolutePath, childOnReturn, directoryNotice, displayPath, rootLocation, useDirectoryReader,
  type Directory, type Location,
} from './directory'

const props = defineProps<{ root?: string }>()
const emit = defineEmits<{ open: [directory: Directory] }>()
const { t } = useI18n()
const input = useTemplateRef('input')
const draft = ref(props.root ?? '')
const notices = useNotices()
const cursor = ref('')
const directory = shallowRef<Directory>()
const { pending, reading, failure, read, retry, cancel } = useDirectoryReader((dir, action) => {
  if (action === 'open') emit('open', dir)
  else {
    if (action !== 'refresh') cursor.value = childOnReturn(directory.value, dir)
    directory.value = dir
    draft.value = absolutePath(dir)
  }
})
const current = computed(() => directory.value ?? rootLocation(draft.value.startsWith('/') ? draft.value : props.root ?? ''))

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
  if ((failed.action === 'input' || failed.action === 'open') && absolutePath(failed.target) !== absolutePath(directory.value)) {
    directory.value = undefined
    return
  }
  notices.show('directory', { ...directoryNotice(failed), retry })
})

function edit(value: string) {
  cancel()
  draft.value = value
}

function go() {
  if (!draft.value) return
  input.value?.blur()
  read(rootLocation(draft.value), 'input')
}

function navigate(target: Location, action?: 'up' | 'refresh') {
  draft.value = absolutePath(target)
  read(target, target.root ? action : 'initial')
}

function stop() {
  cancel()
  draft.value = absolutePath(current.value)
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
        <DialogTitle>{{ t('openFolder') }}</DialogTitle>
        <DialogClose class="toolbar-button" :aria-label="t('close')"><X :size="20" /></DialogClose>
      </div>
      <form class="path-field" @submit.prevent="go">
        <FolderOpen :size="19" class="shrink-0" />
        <input ref="input" :value="displayPath(draft)" :placeholder="t('absolutePath')" :aria-label="t('absolutePath')"
               enterkeyhint="go" autocomplete="off" autocapitalize="off" autocorrect="off" :spellcheck="false"
               :aria-invalid="!!failure && !directory" @input="edit(($event.target as HTMLInputElement).value)">
        <button class="toolbar-button" :title="t('go')" :aria-label="t('go')" :disabled="!draft">
          <ArrowRight :size="19" />
        </button>
      </form>
      <PathBar :location="current" absolute :busy="!!pending" @navigate="navigate" @cancel="stop" />
      <div v-if="directory" class="relative flex min-h-0 flex-1 flex-col">
        <DirectoryList :directory="directory" :cursor="cursor" :reading="reading"
                       selecting @navigate="navigate" @move-cursor="cursor = $event" />
        <NoticeStack local />
      </div>
      <div v-else-if="failure" class="folder-error" role="alert">
        {{ t('folderError.' + failure.error) }}
        <button @click="retry">{{ t('retry') }}</button>
      </div>
      <div v-else class="flex-1" />
      <footer>
        <DialogClose class="secondary-button">{{ t('cancel') }}</DialogClose>
        <button class="primary-button" :disabled="!draft" @click="read(rootLocation(draft), 'open')">
          {{ t('openHere') }}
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
