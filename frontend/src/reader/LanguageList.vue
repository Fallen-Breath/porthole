<script setup lang="ts">
import { Check, Search, X } from '@lucide/vue'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from '../files/directory'
import { languageName } from '../preferences/associations'
import { plainText } from '../preferences/languageRules'
import { languageOptions, type LanguageMode } from './syntax'

const props = defineProps<{ selected: string; file?: LanguageMode }>()
const emit = defineEmits<{ select: [mode: string] }>()
const { t } = useI18n()
const field = useTemplateRef('field')
const choices = useTemplateRef('choices')
const query = ref('')
const languages = languageOptions.map(mode => ({
  name: mode.name,
  description: mode.extensions.slice(0, 3).map(ext => '.' + ext).join('  '),
  words: [...mode.alias, ...mode.extensions].map(word => word.toLowerCase()),
}))
const entries = computed(() => {
  const plain = languageName(plainText)
  const items = [{
    name: plainText,
    description: plain.toLowerCase() === 'plain text' ? '' : plainText,
    words: [plain.toLowerCase(), 'plain text', 'plaintext', 'txt'],
  }, ...languages]
  const term = query.value.trim().replace(/^\*?\./, '').toLowerCase()
  if (term) {
    const rank = (words: string[]) => words.includes(term) ? 0 : words.some(word => word.startsWith(term)) ? 1 : 2
    return items.filter(item => item.words.some(word => word.includes(term)))
      .sort((a, b) => rank(a.words) - rank(b.words))
  }
  const chosen = items.findIndex(item => item.name === props.selected)
  if (chosen > 0) items.unshift(...items.splice(chosen, 1))
  if (props.file) {
    const { pattern, automatic } = props.file
    const rule = pattern === props.file.path ? t('modes.path') : pattern && displayPath(pattern)
    const description = (rule ? rule + ' → ' : '') + languageName(automatic)
    items.unshift({ name: '', description, words: [] })
  }
  return items
})

watch(query, () => { if (choices.value) choices.value.scrollTop = 0 })

function focus(index: number) {
  if (index < 0) field.value?.focus()
  else choices.value?.querySelectorAll('button')[index]?.focus()
}

function select(name: string) {
  emit('select', name)
  query.value = ''
  if (choices.value) choices.value.scrollTop = 0
}

function enter(event: KeyboardEvent) {
  if (!event.isComposing && entries.value.length) select(entries.value[0]!.name)
}
</script>

<template>
  <div class="language-list">
    <div class="search-field">
      <Search :size="17" />
      <input ref="field" v-model="query" :placeholder="t('modes.search')" :aria-label="t('modes.search')"
             autocomplete="off" autocorrect="off" autocapitalize="none" :spellcheck="false"
             @keydown.down.prevent="focus(0)" @keydown.enter.prevent="enter">
      <button v-if="query" type="button" :aria-label="t('search.clear')" @click="query = ''; field?.focus()">
        <X :size="16" />
      </button>
    </div>
    <div ref="choices" class="choices">
      <button v-for="(item, i) in entries" :key="item.name" type="button" :tabindex="i === 0 ? 0 : -1"
              :aria-pressed="item.name === selected"
              @click="select(item.name)" @keydown.up.prevent="focus(i - 1)" @keydown.down.prevent="focus(i + 1)">
        <span>{{ item.name ? languageName(item.name) : t('modes.automatic') }}</span>
        <small :class="{ automatic: !item.name }">
          {{ item.name && file?.manual === item.name ? t('modes.manual') : item.description }}
        </small>
        <i><Check v-if="item.name === selected" :size="17" /></i>
      </button>
      <p v-if="!entries.length">{{ t('modes.noMatches') }}</p>
    </div>
  </div>
</template>

<style scoped>
.language-list { min-height: 0; flex: 1; display: flex; flex-direction: column; gap: 10px; }
.search-field { margin-inline: var(--inset); display: flex; flex: none; gap: 9px; align-items: center;
  height: var(--field); padding: 0 11px; color: var(--muted); background: var(--surface);
  border-radius: 9px; border: 1px solid var(--input-border); }
.search-field:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 12%, transparent); }
.search-field input { flex: 1; font-size: 16px; min-width: 0; color: var(--ink); outline: none; }
.search-field input::placeholder { color: var(--subtle); }
.search-field button { display: grid; place-items: center; width: 28px; height: 32px; margin-inline-end: -6px; }
.choices { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 8px 8px; scrollbar-width: thin; }
.choices button { display: flex; gap: 10px; align-items: center; min-height: var(--row); text-align: left;
  width: 100%; border-radius: 8px; padding: 6px calc(var(--inset) - 6px); font-size: 15px; }
.choices button:focus-visible { outline-offset: -2px; outline-width: 2px; }
.choices button span { overflow-wrap: anywhere; }
.choices small { margin-left: auto; color: var(--muted); font: 12px/1.4 ui-monospace,monospace;
  overflow: hidden; text-overflow: ellipsis; white-space: pre; }
.choices small.automatic { font-family: inherit; font-size: 13px; }
.choices i { width: 17px; flex: none; }
.choices button[aria-pressed=true] { color: var(--accent); background: var(--selected); }
.choices button[aria-pressed=true] span { font-weight: 600; }
.choices button[aria-pressed=true] small { color: inherit; }
.choices p { margin: 26px auto; color: var(--muted); text-align: center; font-size: 14px; }
@media (hover: hover) {
  .choices button:not([aria-pressed=true]):hover { background: var(--soft); }
  .search-field input { font-size: 14px; }
}
</style>
