<script setup lang="ts">
import { ChevronUp, TriangleAlert, X } from '@lucide/vue'
import { ToastClose, ToastRoot, ToastViewport, useToastManager } from 'reka-ui'
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Notice } from '.'
import BusyButton from '../BusyButton.vue'

defineProps<{ local?: boolean }>()
const { t } = useI18n()
const { toasts, close, update } = useToastManager<Notice>()
const open = computed(() => toasts.value.filter(toast => toast.open))

watchEffect(() => {
  for (const toast of open.value) {
    if (toast.data?.resolved?.()) close(toast.id)
  }
})

async function retry(id: string, action: NonNullable<Notice['retry']>) {
  if (!open.value.some(toast => toast.id === id)) return
  update(id, { status: 'loading' })
  try {
    await action()
  } finally {
    update(id, { status: 'error' })
  }
}

// Focus expands the stack and pauses its timers, including on touch screens.
function toggle(event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  if (button === document.activeElement) button.blur()
  else button.focus({ preventScroll: true })
}
</script>

<template>
  <div class="notice-area density-aware" :class="{ local }">
    <ToastViewport class="notices" :label="t('notices.title')" />
    <ToastRoot v-for="toast in toasts" :key="toast.id" :toast="toast" @escape-key-down.prevent="close(toast.id)"
               class="notice-card notice" :class="{ front: toast.id === open[0]?.id }">
      <template v-if="toast.data">
        <TriangleAlert class="warning shrink-0" :size="18" aria-hidden="true" />
        <div class="message">
          <i18n-t v-if="toast.data.name" :keypath="toast.data.message" scope="global">
            <template #name><bdi>{{ toast.data.name }}</bdi></template>
          </i18n-t>
          <template v-else>{{ t(toast.data.message) }}</template>
          <div v-if="toast.data.path" class="target">
            <bdi class="path">{{ toast.data.path }}</bdi>
            <span v-if="toast.data.label" class="diff-scope">{{ toast.data.label() }}</span>
          </div>
        </div>
        <BusyButton v-if="toast.data.retry" class="retry" :busy="toast.status === 'loading'"
                    @click="retry(toast.id, toast.data.retry)">
          {{ t(toast.data.retryLabel ?? 'common.retry') }}
        </BusyButton>
        <button v-if="open.length > 1 && toast.id === open[0]?.id" class="count"
                :aria-label="t('notices.toggle', { count: open.length })"
                @pointerdown.prevent @click="toggle">
          {{ open.length }}<ChevronUp :size="15" />
        </button>
        <ToastClose class="notice-close" :aria-label="t('common.close')"><X :size="18" /></ToastClose>
      </template>
    </ToastRoot>
  </div>
</template>

<style>
.notice-area {
  --notice-bottom: calc(env(safe-area-inset-bottom) + 12px + var(--notice-offset, 0px));
  position: fixed;
  z-index: 10;
  bottom: var(--notice-bottom);
  left: 50%;
  transform: translateX(-50%);
  width: min(440px, 100% - 24px);
  max-height: calc(100% - var(--notice-bottom) - 12px);
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}

.notice-area.local {
  position: absolute;
  --notice-bottom: 12px;
}

/* Let the toast viewport shrink above any file loads on short screens. */
.notice-area > [role="region"] {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.notices {
  position: relative;
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  align-items: center;
  --notice-warning: #a25908;
}

html[data-theme="dark"] .notices {
  --notice-warning: #ffd79a;
}

.notices[data-expanded]:has(.count) {
  pointer-events: auto;
}

@media (max-height: 540px) {
  .notices[data-expanded]:has(.count) {
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
}

.notice {
  order: var(--reka-toast-index);
  z-index: calc(4 - var(--reka-toast-index));
  width: 100%;
  outline-offset: -3px;
}

.notice:only-child {
  width: max-content;
}

.notice .warning {
  color: var(--notice-warning);
}

.notices:not([data-expanded]) .notice:not(.front) {
  position: absolute;
  bottom: 0;
  height: var(--reka-toast-frontmost-height);
  transform: translateY(calc(-7px * var(--reka-toast-index))) scaleX(calc(1 - .055 * var(--reka-toast-index)));
  background: var(--soft);
  pointer-events: none;
}

.notices:not([data-expanded]) .notice:not(.front) > * {
  visibility: hidden;
}

.notice .message {
  min-width: 0;
  flex: 1;
  padding-inline: 8px;
  overflow-wrap: anywhere;
}

.notice bdi {
  display: inline-block;
  max-width: 100%;
  vertical-align: bottom;
  overflow-x: auto;
  scrollbar-width: none;
  white-space: pre;
  font-weight: 650;
}

.notice .target {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px 6px;
}

.notice .path {
  display: block;
  font: 12px/1.5 ui-monospace, monospace;
  color: var(--muted);
}

.notice .count {
  color: var(--muted);
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  border-radius: 8px;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.notice button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
}

@media (hover: hover) {
  .notice .count:hover { color: var(--accent); }
}

.notice[data-expanded] .count svg {
  transform: rotate(180deg);
}
</style>
