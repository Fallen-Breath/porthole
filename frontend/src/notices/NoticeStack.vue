<script setup lang="ts">
import { ChevronUp, LoaderCircle, TriangleAlert, X } from '@lucide/vue'
import { ToastClose, ToastRoot, ToastViewport, useToastManager } from 'reka-ui'
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Notice } from '.'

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
  <ToastViewport class="notices" :class="{ local }" :label="t('notices.title')" />
  <ToastRoot v-for="toast in toasts" :key="toast.id" :toast="toast" @escape-key-down.prevent="close(toast.id)"
             class="notice" :class="{ front: toast.id === open[0]?.id }">
    <template v-if="toast.data">
      <TriangleAlert class="warning shrink-0" :size="18" aria-hidden="true" />
      <div class="message">
        <i18n-t v-if="toast.data.name" :keypath="toast.data.message" scope="global">
          <template #name><bdi>{{ toast.data.name }}</bdi></template>
        </i18n-t>
        <template v-else>{{ t(toast.data.message) }}</template>
        <bdi v-if="toast.data.path" class="path">{{ toast.data.path }}</bdi>
      </div>
      <button v-if="toast.data.retry" class="retry" :disabled="toast.status === 'loading'"
              :aria-label="t('common.retry')" :aria-busy="toast.status === 'loading'"
              @click="retry(toast.id, toast.data.retry)">
        <LoaderCircle v-if="toast.status === 'loading'" class="animate-spin" :size="18" />
        <template v-else>{{ t('common.retry') }}</template>
      </button>
      <button v-if="open.length > 1 && toast.id === open[0]?.id" class="count"
              :aria-label="t('notices.toggle', { count: open.length })"
              @pointerdown.prevent @click="toggle">
        {{ open.length }}<ChevronUp :size="15" />
      </button>
      <ToastClose class="notice-close" :aria-label="t('common.close')"><X :size="18" /></ToastClose>
    </template>
  </ToastRoot>
</template>

<style>
.notices {
  --notice-bg: #fcfdff;
  --notice-warning: #a25908;
  --notice-bottom: max(12px, env(safe-area-inset-bottom));
  position: fixed;
  z-index: 10;
  bottom: var(--notice-bottom);
  left: 50%;
  transform: translateX(-50%);
  width: min(440px, 100% - 24px);
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  align-items: center;
  pointer-events: none;
}

html[data-theme="dark"] .notices {
  --notice-bg: #253955;
  --notice-warning: #ffd79a;
}

.notices.local {
  position: absolute;
}

/* Leave room for navigation and one row of reader or loading controls. */
.browser.narrow ~ * .notices {
  --notice-bottom: calc(env(safe-area-inset-bottom) + 56px);
}

.browser.narrow:has(.reader-tools .tools, .openings) ~ * .notices {
  --notice-bottom: calc(env(safe-area-inset-bottom) + 102px);
}

.notices[data-expanded]:has(.count) {
  pointer-events: auto;
}

@media (max-height: 540px) {
  .notices[data-expanded]:has(.count) {
    max-height: calc(100% - var(--notice-bottom) - 12px);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
}

.notice {
  display: flex;
  align-items: center;
  flex: none;
  order: var(--reka-toast-index);
  z-index: calc(4 - var(--reka-toast-index));
  width: 100%;
  max-width: 100%;
  padding: 4px 4px 4px 14px;
  border: 1px solid var(--input-border);
  border-radius: 14px;
  background: var(--notice-bg);
  box-shadow: 0 5px 18px #102e5526, 0 1px 4px #102e5514;
  color: var(--ink);
  font-size: 14px;
  pointer-events: auto;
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
