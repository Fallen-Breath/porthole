<script setup lang="ts">
import { Check, X } from '@lucide/vue'
import { DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BusyButton from '../BusyButton.vue'
import { colors, type Favorite } from '../api/locations'
import { displayPath } from '../files/directory'
import { DialogContent } from '../overlays'
import type { Favorites, SaveError } from './locations'

const props = defineProps<{ item: Favorite; favorites: Favorites }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const name = ref(props.item.name)
const color = ref(props.item.color)
const problem = ref<SaveError>()
let submitted: Favorite | undefined

// After signing in, compare the saved value to the submission, not a newer draft.
watch(() => props.favorites.byPath.get(props.item.path), item => {
  if (submitted && item?.name === submitted.name && item.color === submitted.color) problem.value = undefined
})

function close() {
  if (props.favorites.saving) return
  emit('close')
}

async function save() {
  if (props.favorites.saving) return
  submitted = { path: props.item.path, name: name.value, color: color.value }
  problem.value = await props.favorites.save({ action: 'edit', ...submitted })
  if (!problem.value) emit('close')
}
</script>

<template>
  <DialogRoot open @update:open="close">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog panel location-dialog">
        <form class="panel-body" @submit.prevent="save">
          <div class="flex items-center justify-between">
            <DialogTitle>{{ t('favorites.edit') }}</DialogTitle>
            <DialogClose type="button" class="toolbar-button -mr-3" :aria-label="t('common.close')"
                         :disabled="!!favorites.saving"><X :size="20" /></DialogClose>
          </div>
          <DialogDescription class="font-mono text-sm whitespace-pre-wrap text-(--muted) [overflow-wrap:anywhere]">
            {{ displayPath(item.path) }}
          </DialogDescription>
          <fieldset :disabled="!!favorites.saving">
            <label class="block mt-5">
              {{ t('favorites.displayName') }}
              <input v-model="name" class="name" :placeholder="displayPath(item.path.split('/').pop() || '/')"
                     autocomplete="off" :spellcheck="false">
            </label>
            <fieldset class="mt-5">
              <legend>{{ t('favorites.iconColor') }}</legend>
              <div class="colors">
                <label v-for="option in colors" :key="option" :data-color="option" :title="t('favorites.colors.' + option)">
                  <input v-model="color" type="radio" name="color" :value="option"
                         :aria-label="t('favorites.colors.' + option)">
                  <Check v-if="color === option" :size="18" :stroke-width="3" />
                </label>
              </div>
            </fieldset>
          </fieldset>
          <p v-if="problem" role="alert" class="mt-3 text-sm text-(--error)">{{ t('favorites.' + problem) }}</p>
          <footer>
            <DialogClose type="button" class="secondary-button" :disabled="!!favorites.saving">
              {{ t('common.cancel') }}
            </DialogClose>
            <BusyButton class="primary-button" :busy="!!favorites.saving">
              {{ t(problem ? 'common.retry' : 'favorites.save') }}
            </BusyButton>
          </footer>
        </form>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.name {
  display: block;
  width: 100%;
  margin-top: 8px;
  height: 46px;
  font-size: 16px;
  padding-inline: 12px;
  border: 1px solid var(--input-border);
  border-radius: 10px;
  outline-color: var(--accent);
}

.colors {
  display: flex;
  margin: 6px -4px 0;
  gap: clamp(0px, 2vw, 10px);
}

.colors label {
  position: relative;
  cursor: pointer;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  color: white;
}

.colors input {
  appearance: none;
  position: absolute;
  inset: 4px;
  cursor: inherit;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background-color: var(--folder-color);
}

.colors input:checked {
  outline: 2px solid var(--accent);
}

.colors input:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.colors svg {
  pointer-events: none;
  position: relative;
}
</style>
