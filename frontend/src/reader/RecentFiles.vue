<script setup lang="ts">
import { Columns2, LoaderCircle, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import BusyButton from '../BusyButton.vue'
import { displayPath } from '../files/directory'
import { fileIcon } from '../files/display'
import type { RecentFiles } from '../history'
import { useRecentTime } from '../recentTime'

const props = defineProps<{
  visible: boolean
  recent: RecentFiles
  managing: boolean
  canSplit?: boolean
  current?: string
  pending: string[]
  failures: { path: string; message: string }[]
}>()
const emit = defineEmits<{ open: [path: string, other?: boolean]; cancel: [path: string] }>()
const { t } = useI18n()
const { relativeTime, times } = useRecentTime(() => props.visible && !!props.recent.items?.length)

function failure(path: string) {
  return props.failures.find(item => item.path === path)?.message
}

function remove(path: string) {
  if (props.pending.includes(path) || failure(path)) emit('cancel', path)
  props.recent.update({ action: 'remove', path })
}
</script>

<template>
  <section v-show="visible" class="recent-files">
    <div v-if="recent.loadFailed" class="folder-error" role="alert">
      {{ t(recent.items ? 'common.refreshFailed' : 'recent.files.loadFailed') }}
      <BusyButton :busy="recent.loading" @click="recent.load">{{ t('common.retry') }}</BusyButton>
    </div>
    <ul v-if="recent.items?.length" class="density-aware">
      <li v-for="item in recent.items" :key="item.path">
        <button class="file" :aria-busy="pending.includes(item.path)" :disabled="pending.includes(item.path)"
                :aria-current="item.path === current || undefined"
                @click="emit('open', item.path)">
          <LoaderCircle v-if="pending.includes(item.path)" :size="18" class="animate-spin" />
          <component v-else :is="fileIcon(item.path)" :size="18" />
          <span>
            <bdi>
              <template v-for="(part, i) in displayPath(item.path).split('/')" :key="i">
                <template v-if="i">/<wbr></template>{{ part }}
              </template>
            </bdi>
            <small v-if="failure(item.path)" role="alert">{{ t(failure(item.path)!) }}</small>
            <time v-else :datetime="new Date(item.openedAt).toISOString()" :title="times.full.format(item.openedAt)">
              {{ relativeTime(item.openedAt) }}
            </time>
          </span>
        </button>
        <button v-if="managing" class="toolbar-button" :disabled="recent.saving" :title="t('recent.remove')"
                :aria-label="t('recent.remove')" @click="remove(item.path)">
          <X :size="17" />
        </button>
        <button v-else-if="canSplit" class="toolbar-button" :disabled="pending.includes(item.path)"
                :title="t('workspace.openInOtherPane')" @click="emit('open', item.path, true)"
                :aria-label="t('workspace.openInOtherPane') + ' ' + displayPath(item.path)">
          <Columns2 :size="17" />
        </button>
      </li>
    </ul>
    <div v-else-if="recent.items && !recent.loadFailed" class="empty">{{ t('recent.files.empty') }}</div>
    <div v-else-if="!recent.loadFailed" class="empty panel-wait"><LoaderCircle :size="20" class="animate-spin" /></div>
  </section>
</template>

<style scoped>
.recent-files {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px clamp(8px, 4%, 38px);
}

ul {
  max-width: 680px;
  margin-inline: auto;
}

li, .file {
  display: flex;
  align-items: center;
}

li {
  border-bottom: 1px solid var(--border);
}

.file {
  flex: 1;
  min-width: 0;
  padding: var(--row-padding) 12px;
  gap: 12px;
  font-size: 15px;
  text-align: left;
  color: var(--muted);
}

.file span {
  display: grid;
  gap: 3px;
  flex: 1;
  min-width: 0;
  font-size: 13px;
}

.file bdi {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--ink);
  font-size: 15px;
}

.file:is(:enabled:hover, [aria-current]), .file:is(:enabled:hover, [aria-current]) bdi {
  color: var(--accent);
}

small {
  font-size: inherit;
  color: var(--error);
}

.empty {
  margin-top: 15%;
  color: var(--subtle);
  text-align: center;
  font-size: 14px;
}

.recent-popover .recent-files {
  flex: 0 1 auto;
  padding: 4px 0 0;
}

.recent-popover li {
  border: none;
  border-radius: 7px;
}

.recent-popover li:focus-within, .recent-popover li:has(:enabled:hover, [aria-current]) {
  background: var(--soft);
}

.recent-popover .file {
  padding: var(--row-padding) 9px;
  gap: 10px;
}

.recent-popover .file span {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.recent-popover .file bdi { font-size: 14px; }
.recent-popover time { flex: none; font-size: 12px; color: var(--muted); }
.recent-popover .file span:has(small) { display: grid; gap: 2px; }
.recent-popover .empty { margin: 20px auto; }
</style>
