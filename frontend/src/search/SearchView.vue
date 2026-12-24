<script setup lang="ts">
import { CaseSensitive, Regex, Search, WholeWord, X } from '@lucide/vue'
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ContentLine } from '../api/contentSearch'
import ScopeForm from './ScopeForm.vue'
import SearchResults from './SearchResults.vue'
import { fileTarget, type SearchTarget, type useContentSearch, type useFileSearch } from './search'

const props = defineProps<{
  search: ReturnType<typeof useContentSearch> | ReturnType<typeof useFileSearch>
  expanded: boolean
}>()
const emit = defineEmits<{ open: [target: SearchTarget] }>()
const { t } = useI18n()
const options = { caseSensitive: CaseSensitive, wholeWord: WholeWord, regex: Regex }
const field = useTemplateRef('field')
const results = useTemplateRef('results')
const placeholder = computed(() => t(props.search.mode === 'content' ? 'search.textHint' : 'search.fileHint'))
const status = computed(() => props.search.request.status.value)
const waiting = computed(() => props.search.request.busy.value || status.value === 'scheduled')
const showStop = computed(() => props.search.request.showStop.value)
const action = computed(() => t(showStop.value ? 'search.stop' : 'search.title'))

const summary = computed(() => {
  const { search } = props
  if (waiting.value) {
    const result = search.mode === 'content' && search.result.value
    return result ? t('search.runningLines', { count: result.count }) : t('search.running')
  }
  if (search.mode === 'content' && search.result.value) {
    const result = search.result.value
    const lines = t('search.lines', result.count)
    return t('search.count', { files: t('search.paths', result.files.size), lines })
  }
  if (search.mode === 'files' && search.result.value?.files.length) {
    const { files, matched, end } = search.result.value
    if (matched > files.length) {
      return t(end === 'complete' ? 'search.top' : 'search.partialTop', { count: files.length, matched })
    }
    return t('search.paths', files.length)
  }
  if (status.value === 'stopped') return t('search.stopped')
  return status.value === 'complete' ? t('search.empty') : ''
})
const warning = computed(() => {
  const state = status.value
  if (waiting.value || state === 'idle' || state === 'complete') return ''
  if (state === 'stopped' && !props.search.result.value) return ''
  if (['notFound', 'notDirectory', 'permissionDenied', 'cycle', 'tooManyLinks'].includes(state)) return t('files.error.' + state)
  return t('search.' + state)
})

function submit(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  props.search.submit()
}

let pressedStop = false

function pressButton() {
  pressedStop = showStop.value
}

function activateButton(event: MouseEvent) {
  // A query can finish or reveal the stop button before the pointer is released.
  if (event.detail && pressedStop !== showStop.value) return
  if (showStop.value) props.search.stop()
  else props.search.submit()
}

function focusResults(event: KeyboardEvent) {
  if (event.isComposing || !results.value || (waiting.value && props.search.mode === 'files')) return
  event.preventDefault()
  results.value.focus()
}

function open(path: string, hit?: ContentLine) {
  const position = hit
    ? { line: hit.line, column: hit.column ?? 1, length: hit.length }
    : fileTarget(props.search.input.query).position
  emit('open', { path, position })
}

function focus(select: boolean) {
  if (!select && props.search.input.query) return
  field.value?.focus()
  field.value?.select()
}

defineExpose({ focus })
</script>

<template>
  <div class="search-view">
    <header>
      <div class="phrase">
        <div class="field">
          <input ref="field" v-model="search.input.query" :placeholder="placeholder" :aria-label="placeholder" enterkeyhint="search"
                 autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
                 @keydown.enter="submit" @keydown.down.exact="focusResults"
                 @keydown.esc="waiting && !$event.isComposing && search.stop()">
          <button v-if="search.input.query" class="toolbar-button" :aria-label="t('search.clear')" :title="t('search.clear')"
                  @click="search.input.query = ''; field?.focus()">
            <X :size="17" />
          </button>
        </div>
        <button class="submit" :aria-label="action" :title="action" :disabled="!search.input.query"
                @pointerdown="pressButton" @click="activateButton">
          <span v-if="showStop" class="cancel-indicator" aria-hidden="true" />
          <Search v-else :size="18" />
        </button>
      </div>
      <div v-if="search.mode === 'content'" class="options">
        <button v-for="(icon, name) in options" :key="name" class="toolbar-button"
                :title="t('search.' + name)" :aria-label="t('search.' + name)" :aria-pressed="search.input.match[name]"
                @click="search.input.match[name] = !search.input.match[name]">
          <component :is="icon" :size="20" />
        </button>
      </div>
      <ScopeForm v-if="expanded" :preferences="search.input.preferences"
                 :filters="search.mode === 'content' ? search.input.filters : undefined" />
    </header>
    <div v-if="summary || warning" class="status" role="status">
      <span v-if="summary">{{ summary }}</span>
      <span v-if="warning" class="warning">
        {{ warning }}
        <button v-if="['connection', 'busy', 'timeout', 'readFailed', 'unavailable', 'incomplete'].includes(status)"
                @click="search.submit()">{{ t('common.retry') }}</button>
      </span>
    </div>
    <div class="body">
      <SearchResults v-if="search.mode === 'content' && search.result.value" ref="results"
                     v-model="search.input.selected" :content="search.result.value" @open="open" />
      <SearchResults v-else-if="search.mode === 'files' && search.result.value?.files.length" ref="results"
                     v-model="search.input.selected" :files="search.result.value.files" :class="{ stale: waiting }"
                     :inert="waiting" @open="open" />
    </div>
  </div>
</template>

<style scoped>
.search-view {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
}

header {
  flex: none;
  max-height: max(60%, 100% - 132px);
  overflow-y: auto;
  padding: 0 14px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}

.phrase, .field, .options, .status {
  display: flex;
  align-items: center;
}

.phrase {
  height: 44px;
  border-radius: 9px;
  outline: 1px solid var(--input-border);
  outline-offset: -1px;
}
.phrase:focus-within { outline-color: var(--accent); }
.phrase button:focus-visible { outline-offset: -3px; }
.field { flex: 1; min-width: 0; height: 100%; }
.field input { min-width: 0; flex: 1; height: 100%; padding-left: 12px; outline: none; font-size: 16px; caret-color: var(--accent); }
.field input::placeholder { color: var(--subtle); }
.field .toolbar-button { min-width: 40px; }
.submit {
  position: relative;
  display: grid;
  place-items: center;
  width: 46px;
  height: 100%;
  border-radius: 9px;
  color: var(--accent);
}

.submit::before {
  content: '';
  position: absolute;
  inset: 23% auto 23% 0;
  width: 1px;
  background: var(--border);
}

.submit:disabled { color: var(--muted); }

.cancel-indicator::before {
  content: '';
  width: 11px;
  height: 11px;
  border-radius: 2px;
  background: currentColor;
}

.cancel-indicator::after {
  border-left-color: color-mix(in srgb, currentColor 18%, transparent);
  border-bottom-color: color-mix(in srgb, currentColor 18%, transparent);
}

.options { margin: 4px 0 4px -6px; gap: 4px; }
.options .toolbar-button {
  padding: 0;
  border: 2px solid transparent;
  background-clip: padding-box;
}
.options [aria-pressed="true"] { color: var(--accent); background-color: var(--selected); }
.options + .scope { border-top: 1px solid var(--border); padding: 10px 0 4px; }
.phrase + .scope { padding: 4px 0; }
.phrase:last-child { margin-bottom: 10px; }

.status {
  flex: none;
  flex-wrap: wrap;
  column-gap: 6px;
  padding: 7px 16px 3px;
  color: var(--muted);
  font-size: 13px;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}
.warning { color: var(--warning); }
.warning button { color: var(--accent); font-weight: 600; margin-inline-start: 6px; }
.body { flex: 1; position: relative; min-height: 0; }
.stale { opacity: .55; }

[data-density="compact"] .phrase { height: 40px; }
[data-density="compact"] .status { padding-block: 5px 2px; }
[data-density="compact"] .field input { font-size: 15px; }
[data-density="compact"] .submit { width: 42px; }
[data-density="compact"] .cancel-indicator::before { width: 9px; height: 9px; }
@container (width < 350px) {
  header { padding-inline: 12px; }
  .status { padding-inline: 14px; }
}
</style>
