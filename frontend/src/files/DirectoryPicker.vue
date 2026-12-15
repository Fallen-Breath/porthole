<script setup lang="ts">
import { ArrowRight, FolderOpen, X } from '@lucide/vue'
import { DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogTitle } from 'reka-ui'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import DirectoryList from './DirectoryList.vue'
import PathBar from './PathBar.vue'
import { absolutePath, displayPath, rootLocation, useDirectory, type Directory, type Location } from './directory'

const props = defineProps<{ root: string }>()
const emit = defineEmits<{ open: [directory: Directory] }>()
const { t } = useI18n()
const input = useTemplateRef('input')
const draft = ref(props.root)
const { directory, pending, failure, read, retry, cancel } = useDirectory(dir => emit('open', dir))
const current = computed(() => directory.value ?? rootLocation(draft.value.startsWith('/') ? draft.value : props.root))

// Reveal the chosen name on long paths without moving the cursor during manual edits.
watch([input, draft], ([field]) => {
  if (field && field !== document.activeElement) field.scrollLeft = field.scrollWidth
}, { flush: 'post' })

watch(directory, loaded => {
  if (loaded) draft.value = absolutePath(loaded)
})

// Keep the list mounted while a typed path is pending, so cancelling preserves its position.
watch(failure, failed => {
  if (!failed || !directory.value || (failed.action !== 'input' && failed.action !== 'open')) return
  if (absolutePath(failed.target) !== absolutePath(directory.value)) directory.value = undefined
})

function edit(value: string) {
  cancel()
  draft.value = value
}

function go() {
  input.value?.blur()
  read(rootLocation(draft.value), 'input')
}

function navigate(target: Location, action?: 'up' | 'refresh') {
  draft.value = absolutePath(target)
  read(target, action)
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

read(current.value)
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
      <DirectoryList v-if="directory" :directory="directory" :pending="pending?.target" :failure="failure"
                     selecting @navigate="navigate" @retry="retry" />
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
  padding: 10px 9px 8px 20px;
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
  height: 44px;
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
  padding: 14px 16px;
  border-top: 1px solid var(--border);
  --action-height: 44px;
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
  .picker-title, footer {
    padding-block: 3px;
  }
}
</style>
