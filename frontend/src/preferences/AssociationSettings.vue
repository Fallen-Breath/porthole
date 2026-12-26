<script setup lang="ts">
import { ChevronRight, Plus, X } from '@lucide/vue'
import { DialogOverlay, DialogPortal, DialogRoot } from 'reka-ui'
import { nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { displayPath } from '../files/directory'
import { DialogContent } from '../overlays'
import ReaderLoading from '../reader/ReaderLoading.vue'
import { views } from '../reader/loadViews'
import { associations, languageName, setLanguage } from './associations'

const { t } = useI18n()
const editing = ref<string>()
const managing = ref(false)
const section = useTemplateRef('section')

watch(associations, rules => { if (!rules.size) managing.value = false })

async function remove(pattern: string, index: number, event: MouseEvent) {
  setLanguage(associations, pattern)
  if (event.detail) return
  await nextTick()
  const buttons = section.value?.querySelectorAll<HTMLButtonElement>('.remove, .add')
  buttons?.[Math.min(index, buttons.length - 1)]?.focus()
}
</script>

<template>
  <section ref="section">
    <header>
      <h4>{{ t('modes.rules') }}</h4>
      <div class="actions">
        <button v-if="associations.size" class="toolbar-button" @click="managing = !managing">
          {{ t(managing ? 'common.done' : 'common.manage') }}
        </button>
        <button v-if="!managing" class="toolbar-button add" @click="editing = ''">
          <Plus :size="17" />{{ t('modes.add') }}
        </button>
      </div>
    </header>
    <component :is="managing ? 'div' : 'button'" v-for="([pattern, language], index) in associations"
               :key="pattern" class="rule-row" @click="!managing && (editing = pattern)">
      <code>{{ displayPath(pattern) }}</code>
      <span>{{ languageName(language) }}</span>
      <button v-if="managing" class="toolbar-button remove" :title="t('modes.remove')"
              :aria-label="t('modes.remove') + ' ' + displayPath(pattern)" @click.stop="remove(pattern, index, $event)">
        <X :size="17" />
      </button>
      <ChevronRight v-else :size="17" />
    </component>
    <p v-if="!associations.size">{{ t('modes.empty') }}</p>
  </section>
  <DialogRoot v-if="editing !== undefined" open @update:open="editing = undefined">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay layer" />
      <DialogContent as-child class="dialog" :aria-describedby="undefined">
        <component v-if="views" :is="views.LanguagePanel" :pattern="editing" @close="editing = undefined" />
        <ReaderLoading v-else :failed="views === null" />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
header, .rule-row { display: flex; align-items: center; gap: 9px; justify-content: space-between; }
header { flex-wrap: wrap; row-gap: 0; min-height: 42px; margin-bottom: 4px; }
h4 { font-weight: 650; line-height: 1.4; }
.actions { display: flex; margin-inline: auto -6px; }
.actions button { gap: 5px; color: var(--accent); }
.rule-row { min-height: 53px; padding: 10px 0; width: 100%; text-align: left; overflow-wrap: anywhere; }
.rule-row + .rule-row { border-top: 1px solid var(--border); }
.rule-row code { white-space: pre-wrap; font-size: 14px; }
.rule-row span {
  flex: none;
  max-width: 45%;
  margin-inline-start: auto;
  color: var(--muted);
  text-align: right;
}
.rule-row > svg { flex: none; color: var(--muted); }
.remove { flex: none; margin-block: -10px; margin-inline-end: -10px; }
p { margin-block: 18px; font-size: 14px; color: var(--muted); }
.layer { backdrop-filter: blur(1px); }
@media (hover: hover) {
  button.rule-row:hover, button.rule-row:hover span, button.rule-row:hover svg { color: var(--accent); }
  .remove:hover { color: var(--error); }
}
</style>
