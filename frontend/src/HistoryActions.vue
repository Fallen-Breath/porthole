<script setup lang="ts">
import { LoaderCircle, RefreshCw } from '@lucide/vue'
import {
  DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger,
} from 'reka-ui'
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RecentDirectories, RecentFiles } from './history'
import { DialogContent } from './overlays'

const props = defineProps<{ recent: RecentDirectories | RecentFiles }>()
const managing = defineModel<boolean>({ required: true })
const emit = defineEmits<{ cancel: []; cleared: [] }>()
const { t } = useI18n()
const all = 'hasHistory' in props.recent
const available = computed(() => 'hasHistory' in props.recent ? props.recent.hasHistory : !!props.recent.items?.length)
const refreshing = computed(() => props.recent.loading && !!props.recent.items && !props.recent.loadFailed)
const refresh = useTemplateRef('refresh')

watch(available, value => { if (!value) managing.value = false })

function toggle() {
  if (!managing.value) emit('cancel')
  managing.value = !managing.value
}

async function clear() {
  props.recent.update({ action: 'clear' })
  managing.value = false
  // Clearing replaces the trigger and may remove the management button too.
  await nextTick()
  if (all) emit('cleared')
  else refresh.value?.focus()
}
</script>

<template>
  <span v-if="!all && recent.saving" class="panel-wait shrink-0 self-center text-(--muted)" aria-busy="true">
    <LoaderCircle :size="17" class="animate-spin" />
  </span>
  <DialogRoot v-if="managing">
    <DialogTrigger class="toolbar-button" :disabled="recent.saving" @click="emit('cancel')">
      {{ t('recent.clear') }}
    </DialogTrigger>
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog panel location-dialog">
        <div class="panel-body">
          <DialogTitle>{{ t(all ? 'recent.clearAll' : 'recent.files.clear') }}</DialogTitle>
          <DialogDescription class="mt-3 text-(--muted)">
            {{ t(all ? 'recent.clearAllHint' : 'recent.files.clearHint') }}
          </DialogDescription>
          <footer>
            <DialogClose class="secondary-button">{{ t('common.cancel') }}</DialogClose>
            <DialogClose class="primary-button" @click="clear">{{ t('recent.clear') }}</DialogClose>
          </footer>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
  <button v-else-if="!all" ref="refresh" class="toolbar-button" :title="t('common.refresh')"
          :aria-label="t('common.refresh')" :aria-busy="refreshing" :aria-disabled="recent.loading"
          @click="!recent.loading && recent.load()">
    <RefreshCw :size="17" :class="{ 'animate-spin': refreshing }" />
  </button>
  <button v-if="available" class="toolbar-button" @click="toggle">
    {{ t(managing ? 'recent.done' : 'recent.manage') }}
  </button>
</template>
