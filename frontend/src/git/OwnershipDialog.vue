<script setup lang="ts">
import { DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BusyButton from '../BusyButton.vue'
import { addSafeDirectory, type Repository } from '../api/git'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'
import { DialogContent } from '../overlays'

const props = defineProps<{ repository: Repository }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const { t } = useI18n()
const pending = shallowRef<AbortController>()
const error = ref('')

async function confirm() {
  if (pending.value) return
  if (session.state === 'expired') return session.requestLogin()
  const controller = new AbortController()
  pending.value = controller
  error.value = ''
  const result = await addSafeDirectory(props.repository, controller.signal)
  if (controller.signal.aborted) return
  pending.value = undefined
  if (result === 'ok') return emit('saved')
  if (result === 'unauthenticated') return session.requestLogin()
  error.value = result === 'connection' ? 'configUnknown' : result
}

watch(() => session.state, state => {
  if (state !== 'expired' || !pending.value) return
  pending.value.abort()
  pending.value = undefined
  error.value = 'configUnknown'
})
onScopeDispose(() => pending.value?.abort())
</script>

<template>
  <DialogRoot open @update:open="open => { if (!open && !pending) emit('close') }">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog panel location-dialog">
        <div class="panel-body">
          <DialogTitle>{{ t('git.exception.title') }}</DialogTitle>
          <bdi class="mt-2 block font-mono text-sm whitespace-pre-wrap text-(--muted) wrap-anywhere">
            {{ displayPath(repository.root) }}
          </bdi>
          <DialogDescription class="mt-3 text-(--muted)">{{ t('git.exception.scope') }}</DialogDescription>
          <p class="mt-3 text-(--warning)">{{ t('git.exception.risk') }}</p>
          <p v-if="error" class="mt-3 text-sm text-(--error)" role="alert">{{ t('git.error.' + error) }}</p>
          <footer>
            <DialogClose class="secondary-button" :disabled="!!pending">{{ t('common.cancel') }}</DialogClose>
            <BusyButton class="primary-button" :busy="!!pending" @click="confirm">
              {{ t(session.state === 'expired' ? 'auth.signInAgain' : 'git.exception.confirm') }}
            </BusyButton>
          </footer>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
