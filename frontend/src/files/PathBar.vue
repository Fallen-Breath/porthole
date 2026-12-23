<script setup lang="ts">
import { ArrowUp, ChevronRight, FoldVertical, RefreshCw, X } from '@lucide/vue'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import RefreshMenu from '../RefreshMenu.vue'
import { scrollHorizontally } from '../scroll'
import { childOf, displayPath, rootLocation, type Location } from './directory'

const props = defineProps<{ location: Location; picker?: boolean; busy: boolean; tree?: boolean; watching?: boolean }>()
const emit = defineEmits<{ navigate: [target: Location, action?: 'up' | 'refresh']; cancel: []; collapse: [] }>()
const { t } = useI18n()
const trail = useTemplateRef('trail')
const refreshOpen = ref(false)
const hasMenu = computed(() => !props.picker && !props.busy)
const refreshLabel = computed(() => t(props.busy ? 'files.stopLoading'
  : props.picker ? 'common.refresh' : 'workspace.refreshOptions'))

// Keep the focused button in place when a manual refresh turns into a cancel action.
function toggleRefresh(open: boolean) {
  if (open && props.busy) emit('cancel')
  else if (open && props.picker) emit('navigate', props.location, 'refresh')
  else refreshOpen.value = open
}

const steps = computed(() => {
  const { root, path } = props.location
  const items = []
  if (!root) return []
  if (props.picker) {
    items.push({ name: '/', target: rootLocation('/') })
    let prefix = ''
    for (const name of root.split('/').filter(Boolean)) {
      prefix += '/' + name
      items.push({ name, target: rootLocation(prefix) })
    }
  } else {
    items.push({ name: root.split('/').pop() || '/', target: rootLocation(root) })
  }
  let target = rootLocation(root)
  if (path) {
    for (const name of path.split('/')) {
      target = childOf(target, name)
      items.push({ name, target })
    }
  }
  return items
})
const parent = computed(() => steps.value.at(-2)?.target)

function showCurrent() {
  if (trail.value) trail.value.scrollLeft = trail.value.scrollWidth
}

const resize = new ResizeObserver(showCurrent)
onMounted(() => resize.observe(trail.value!))
onUnmounted(() => resize.disconnect())
watch([() => props.location.root, () => props.location.path], showCurrent, { flush: 'post' })
</script>

<template>
  <div class="path-bar density-aware">
    <button v-if="tree" class="toolbar-button" :title="t('files.collapseAll')" :aria-label="t('files.collapseAll')"
            @click="emit('collapse')">
      <FoldVertical :size="18" />
    </button>
    <button v-else class="toolbar-button" :disabled="!parent" :title="t('files.up')" :aria-label="t('files.up')"
            @click="parent && emit('navigate', parent, 'up')">
      <ArrowUp :size="19" />
    </button>
    <nav ref="trail" :aria-label="t('files.path')" @wheel="scrollHorizontally">
      <template v-for="({ name, target }, index) in steps" :key="index">
        <ChevronRight v-if="index" :size="14" aria-hidden="true" />
        <span v-if="index === steps.length - 1" aria-current="location">{{ displayPath(name) }}</span>
        <button v-else @click="emit('navigate', target)">{{ displayPath(name) }}</button>
      </template>
    </nav>
    <PopoverRoot :open="refreshOpen" @update:open="toggleRefresh">
      <PopoverTrigger as-child>
        <button class="toolbar-button" :class="{ busy }" :title="refreshLabel"
                :aria-label="refreshLabel" :aria-haspopup="hasMenu ? 'dialog' : undefined"
                :aria-expanded="hasMenu ? refreshOpen : undefined">
          <RefreshCw :size="17" />
          <span v-if="busy"><X :size="17" /></span>
        </button>
      </PopoverTrigger>
      <RefreshMenu v-if="!picker" :label="t('files.refresh')" :watching="watching"
                   @refresh="emit('navigate', location, 'refresh')" />
    </PopoverRoot>
    <slot />
  </div>
</template>

<style scoped>
.path-bar, nav {
  display: flex;
  min-width: 0;
  color: var(--muted);
}

.path-bar {
  padding: 3px 6px;
  border-bottom: 1px solid var(--border);
}

nav {
  flex: 1;
  overflow-x: auto;
  scrollbar-width: none;
  white-space: pre;
  font-size: 14px;
}

nav > * {
  flex: none;
}

nav svg {
  align-self: center;
}

nav button, nav span {
  display: inline-flex;
  align-items: center;
  min-height: var(--control-size);
  padding-inline: 7px;
}

nav button:hover {
  color: var(--accent);
  text-decoration: underline;
}

nav button:focus-visible {
  outline-offset: -3px;
}

nav span {
  color: var(--ink);
  font-weight: 600;
}

.toolbar-button[data-state="open"] {
  color: var(--accent);
  background: var(--soft);
}

.busy {
  position: relative;
}

.busy span {
  position: absolute;
  display: grid;
  place-items: center;
  inset: 0;
  margin: auto;
  width: calc(var(--control-size) - 10px);
  aspect-ratio: 1;
  background: var(--soft);
  color: var(--accent);
  border-radius: 50%;
  animation: show-wait 60ms 100ms backwards;
}

.busy span::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 2px solid transparent;
  border-top-color: currentColor;
  border-right-color: currentColor;
  border-radius: inherit;
  animation: spin 1s linear infinite;
}
</style>
