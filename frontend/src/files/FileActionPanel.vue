<script setup lang="ts">
import { X } from '@lucide/vue'
import {
  DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle,
  PopoverPortal, PopoverRoot,
} from 'reka-ui'
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DirectoryEntry } from '../api/directory'
import { DialogContent, PopoverContent } from '../overlays'
import { displayPath } from './directory'
import { fileIcon } from './display'

const props = defineProps<{ anchor?: DOMRect; name: string; label?: string; item?: DirectoryEntry; onBack?: () => void }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const rect = props.anchor
const reference = rect && matchMedia('(min-width: 360px) and (min-height: 400px)').matches
  ? { getBoundingClientRect: () => rect } : undefined
const previousFocus = document.activeElement
const panel = useTemplateRef('panel')

function escape(event: KeyboardEvent) {
  if (!props.onBack) return
  event.preventDefault()
  props.onBack()
}

function focusContextMenu(event: Event) {
  // Right clicks anchor at a point. Keyboard openings use the trigger's bounds
  // and should keep Reka's default focus on the first action.
  if (rect?.width !== 0 || rect.height !== 0) return
  event.preventDefault()
  panel.value?.focus({ preventScroll: true })
}

// Keep Enter on the highlighted action. A stationary pointer must not override Tab.
function followPointer(event: PointerEvent) {
  if (event.pointerType !== 'mouse' || (!event.movementX && !event.movementY)) return
  const action = (event.target as Element).closest<HTMLElement>('button:enabled, a[href]')
  action?.focus({ preventScroll: true })
}

// The virtual list and reader open this panel without a PopoverTrigger.
function restoreFocus(event: Event) {
  const active = document.activeElement
  if (active !== document.body && !(event.target as HTMLElement).contains(active)) return
  event.preventDefault()
  if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
}
</script>

<template>
  <PopoverRoot v-if="reference" open @update:open="emit('close')">
    <PopoverPortal>
      <PopoverContent as-child :aria-label="[displayPath(name), label].filter(Boolean).join(' ')" :reference="reference"
                      align="start" :side-offset="2" :collision-padding="8" sticky="always" prioritize-position
                      @open-auto-focus="focusContextMenu" @close-auto-focus="restoreFocus" @escape-key-down="escape">
        <div ref="panel" class="actions action-popover density-aware" @pointermove="followPointer"><slot /></div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
  <DialogRoot v-else open @update:open="emit('close')">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog actions" :aria-describedby="undefined" :on-back @open-auto-focus="focusContextMenu">
        <header>
          <component :is="fileIcon(item ?? name)" :size="20" class="shrink-0 text-(--accent)" />
          <DialogTitle class="flex min-w-0 flex-1 items-center gap-2">
            <bdi class="min-w-0">{{ displayPath(name) }}</bdi>
            <span v-if="label" class="diff-scope">{{ label }}</span>
          </DialogTitle>
          <DialogClose class="toolbar-button" :aria-label="t('common.close')"><X :size="19" /></DialogClose>
        </header>
        <div ref="panel" class="action-list" tabindex="-1" @pointermove="followPointer"><slot /></div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.actions {
  overflow-wrap: anywhere;
}

.action-list, .action-popover {
  overflow-y: auto;
  overscroll-behavior: contain;
  outline: none;
}

.action-popover {
  z-index: 20;
  width: min(330px, 100vw - 16px);
  max-height: var(--reka-popover-content-available-height);
  padding: 5px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 11px;
  box-shadow: 0 8px 28px rgb(0 13 40 / 14%), 0 1px 4px rgb(0 13 40 / 10%);
}

.dialog.actions {
  display: flex;
  flex-direction: column;
  width: min(420px, 100vw - 28px);
  height: fit-content;
  max-height: calc(100dvh - 28px);
  padding: 8px;
  border-radius: 16px;
}

header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  padding-left: 12px;
  font-weight: 650;
  margin-bottom: 4px;
}

bdi {
  display: block;
  max-height: 30dvh;
  overflow-y: auto;
  white-space: pre-wrap;
}

.actions :deep(.action) {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: calc(var(--control-size) + 2px);
  gap: 12px;
  padding-inline: 12px;
  border-radius: 9px;
  font-size: 15px;
}

:is(.action-list, .action-popover) :deep(:is(button, a):focus:is(:hover, :focus-visible)) {
  color: var(--accent);
  background-color: var(--soft);
  /* Forced colors replace the background, but keep the outline. */
  outline: 2px solid transparent;
  outline-offset: -2px;
}

.action-popover :deep(.action) {
  padding-inline: 10px;
  gap: 10px;
  border-radius: 6px;
  font-size: 14px;
}
</style>
