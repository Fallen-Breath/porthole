<script setup lang="ts">
import { FolderTree, SlidersHorizontal, TextSearch } from '@lucide/vue'
import { computed, nextTick, reactive, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import SearchView from './SearchView.vue'
import {
  initialPreferences, useContentSearch, useFileSearch, type SearchMode, type SearchSnapshot, type SearchTarget,
} from './search'

const props = defineProps<{ root: string; initial?: SearchSnapshot }>()
const emit = defineEmits<{ open: [target: SearchTarget] }>()
const { t } = useI18n()
const modes = { content: TextSearch, files: FolderTree }
const mode = ref<SearchMode>(props.initial?.mode ?? 'content')
const content = useContentSearch(props.root, props.initial?.content)
const files = useFileSearch(props.root, props.initial?.files)
const contentView = useTemplateRef('contentView')
const fileView = useTemplateRef('fileView')
const expanded = reactive({ content: false, files: false })
const filtered = computed(() => {
  const search = mode.value === 'content' ? content : files
  const { useGitignore, includeHidden } = search.input.preferences
  if (useGitignore !== initialPreferences.useGitignore || includeHidden !== initialPreferences.includeHidden) return true
  if (search.mode === 'files') return false
  const { subdir, include, exclude } = search.input.filters
  return !!(subdir || include || exclude)
})

function focus(next?: SearchMode, subdir?: string) {
  if (next) mode.value = next
  if (subdir !== undefined) {
    content.input.filters.subdir = subdir
    expanded.content = true
  }
  nextTick(() => {
    const view = mode.value === 'content' ? contentView.value : fileView.value
    view?.focus(!!next)
  })
}

function snapshot(): SearchSnapshot {
  return { mode: mode.value, files: files.input, content: content.input }
}

defineExpose({ focus, snapshot })
</script>

<template>
  <div class="search-panel density-aware">
    <div class="intent">
      <div class="segmented-control">
        <label v-for="(icon, name) in modes" :key="name">
          <input v-model="mode" type="radio" name="search-mode" :value="name">
          <component :is="icon" :size="17" />{{ t('search.' + name) }}
        </label>
      </div>
      <button class="toolbar-button scope-button" :class="{ filtered }" :aria-expanded="expanded[mode]"
              :title="t('search.scope')" :aria-label="t('search.scope')" @click="expanded[mode] = !expanded[mode]">
        <SlidersHorizontal :size="18" />
      </button>
    </div>
    <!-- Each list keeps its own viewport height when the other mode has different controls. -->
    <div class="views">
      <SearchView ref="contentView" :search="content" :expanded="expanded.content" :inert="mode !== 'content'"
                  @open="emit('open', $event)" />
      <SearchView ref="fileView" :search="files" :expanded="expanded.files" :inert="mode !== 'files'"
                  @open="emit('open', $event)" />
    </div>
  </div>
</template>

<style scoped>
.search-panel {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  font-size: 14px;
  container-type: size;
}
.views { position: relative; flex: 1; min-height: 0; }
.views > [inert] { visibility: hidden; }

.intent {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 10px 14px;
  background: var(--surface);
}
.segmented-control { flex: 1; max-width: 260px; }
.segmented-control label { white-space: nowrap; }
.scope-button { position: relative; margin-right: -5px; }
.scope-button[aria-expanded="true"] {
  color: var(--accent);
  background: var(--soft);
}

.scope-button.filtered[aria-expanded="false"]::after {
  content: '';
  position: absolute;
  top: calc(50% - 12px);
  right: calc(50% - 13px);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 2px var(--surface);
}

@container (width < 350px) {
  .intent { padding-inline: 12px; }
  .segmented-control label { flex-basis: auto; }
}
</style>
