<script setup lang="ts">
import { ChevronUp, Folder, LoaderCircle, Plus, X } from '@lucide/vue'
import { DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { changeTrust, type Repository, type TrustPath, type TrustTarget } from '../api/git'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'
import { DialogContent } from '../overlays'

const props = defineProps<{ repository?: Repository; directories?: string[] }>()
const emit = defineEmits<{ close: []; saved: [paths: string[]] }>()
const { t } = useI18n()
const draft = ref<string>()
const adding = computed(() => draft.value !== undefined)
const relativePath = computed(() => !!draft.value && !draft.value.startsWith('/'))
const input = useTemplateRef('input')
const scope = ref<'worktree' | 'parent'>('worktree')
const target = shallowRef<TrustTarget>()
const paths = shallowRef<TrustPath[]>()
const removing = ref('')
const error = ref('')
const pending = shallowRef<AbortController>()
const saving = ref(false)

function cancel() {
  pending.value?.abort()
  pending.value = undefined
  saving.value = false
}

onScopeDispose(cancel)
watch(input, field => field?.focus())
watch(() => session.state, state => {
  if (state === 'expired') {
    if (saving.value) error.value = 'unknown'
    cancel()
  } else if ((state === 'authenticated' || state === 'disabled') && target.value && !paths.value && !error.value) {
    // Resume only the interrupted preview. Never repeat a write after login.
    preview(target.value)
  }
})

async function submit(change: Parameters<typeof changeTrust>[0]) {
  if (saving.value) return
  error.value = ''
  if (session.state === 'expired') return session.requestLogin()
  cancel()
  const controller = new AbortController()
  pending.value = controller
  saving.value = change.action !== 'preview'
  const result = await changeTrust(change, controller.signal)
  if (controller.signal.aborted) return
  pending.value = undefined
  saving.value = false
  if (result === 'unauthenticated') return session.requestLogin()
  if (typeof result === 'string') {
    error.value = result === 'connection' && change.action !== 'preview' ? 'unknown' : result
    return
  }
  if ('preview' in result) {
    paths.value = result.preview
    if (result.changed && result.preview.length) error.value = 'scopeChanged'
    return
  }
  emit('saved', result.directories)
  if (props.repository) emit('close')
  else {
    if (change.action === 'add') draft.value = undefined
    back()
  }
}

function preview(input: TrustTarget) {
  target.value = input
  paths.value = undefined
  void submit({ ...input, action: 'preview' })
}

function back() {
  if (props.repository || (!target.value && !removing.value)) return emit('close')
  cancel()
  target.value = undefined
  paths.value = undefined
  removing.value = ''
  error.value = ''
}

if (props.repository) {
  const path = props.repository.path
  watch(scope, scope => preview({ path, scope }), { immediate: true })
}
</script>

<template>
  <DialogRoot open @update:open="open => { if (!open && !saving) emit('close') }">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog panel location-dialog trust-dialog" :aria-describedby="undefined">
        <div class="panel-body">
          <div class="flex items-center justify-between">
            <DialogTitle>{{ t(removing ? 'git.revokeTitle' : target ? 'git.confirmTitle' : 'git.directories') }}</DialogTitle>
            <button v-if="!target && !removing" class="toolbar-button ml-auto" :aria-expanded="adding"
                    :title="t(adding ? 'common.cancel' : 'git.add')" :aria-label="t(adding ? 'common.cancel' : 'git.add')"
                    @click="draft = adding ? undefined : ''">
              <component :is="adding ? ChevronUp : Plus" :size="20" />
            </button>
            <DialogClose v-if="!removing" class="toolbar-button -mr-3" :disabled="saving" :aria-label="t('common.close')">
              <X :size="20" />
            </DialogClose>
          </div>
          <bdi v-if="removing" class="mt-2 block">{{ displayPath(removing) }}</bdi>
          <template v-else-if="target">
            <div v-if="repository && repository.root !== '/'" class="segmented-control mt-2 text-sm">
              <label v-for="option in (['worktree', 'parent'] as const)" :key="option">
                <input v-model="scope" type="radio" name="trust-scope" :disabled="saving" :value="option">
                {{ t('git.scope.' + option) }}
              </label>
            </div>
            <template v-if="paths?.length">
              <div v-for="{ path, role } in paths" :key="path" class="path">
                <Folder :size="17" />
                <div class="min-w-0">
                  <div v-if="paths.length > 1 || role !== target.scope" class="text-sm font-medium">
                    {{ t('git.scope.' + role) }}
                  </div>
                  <bdi class="block">{{ displayPath(path) }}</bdi>
                </div>
              </div>
              <p>{{ t('git.coverage') }}</p>
              <p class="risk">{{ t('git.risk') }}</p>
            </template>
            <p v-else-if="paths">{{ t('git.covered') }}</p>
            <LoaderCircle v-else-if="pending" class="animate-spin mx-auto my-5" :size="20" />
          </template>
          <template v-else>
            <form v-if="adding" @submit.prevent="draft && !relativePath && preview({ scope: 'directory', path: draft })">
              <input ref="input" v-model="draft" :placeholder="t('files.picker.absolutePath')"
                     :aria-label="t('files.picker.absolutePath')" :aria-invalid="relativePath"
                     autocomplete="off" autocapitalize="off" autocorrect="off" :spellcheck="false">
              <button class="toolbar-button shrink-0" :disabled="!draft || relativePath">{{ t('git.add') }}</button>
            </form>
            <p v-if="relativePath" class="error" role="alert">{{ t('files.error.invalidPath') }}</p>
            <ul v-if="directories?.length">
              <li v-for="dir in directories" :key="dir">
                <bdi>{{ displayPath(dir) }}</bdi>
                <button class="toolbar-button" @click="removing = dir">{{ t('git.revoke') }}</button>
              </li>
            </ul>
            <p v-else-if="!directories || !adding">{{ t(directories ? 'git.noTrust' : 'git.trustUnavailable') }}</p>
          </template>
          <p v-if="error" class="error" role="alert">{{ t('git.error.' + error) }}</p>
          <footer v-if="target || removing">
            <button class="secondary-button" :disabled="saving" @click="back">
              {{ t(paths?.length === 0 ? 'common.close' : 'common.cancel') }}
            </button>
            <button v-if="session.state === 'expired' && paths?.length !== 0" class="primary-button"
                    @click="session.requestLogin()">{{ t('auth.signInAgain') }}</button>
            <button v-else-if="removing" class="primary-button" :disabled="saving"
                    @click="submit({ action: 'remove', path: removing })">{{ t('git.revoke') }}</button>
            <button v-else-if="target && paths?.length" class="primary-button" :disabled="saving"
                    @click="submit({ ...target, action: 'add', confirmed: paths })">{{ t('git.trust') }}</button>
            <button v-else-if="target && !paths" class="primary-button" :disabled="!!pending"
                    @click="preview(target)">{{ t('common.retry') }}</button>
          </footer>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
form, li, .path {
  display: flex;
  align-items: center;
  gap: 10px;
}

form {
  margin-top: 8px;
  border: 1px solid var(--input-border);
  border-radius: 10px;
  padding-left: 12px;
}

form input {
  flex: 1;
  min-width: 0;
  outline: none;
  font-size: 16px;
}

form:focus-within { border-color: var(--accent); }
p { color: var(--muted); margin-top: 12px; }
.risk { color: var(--warning); }
.error { color: var(--error); font-size: 14px; }
ul { margin-top: 14px; }
li { padding: 6px 0; border-top: 1px solid var(--border); }
li button { flex-shrink: 0; margin-right: -10px; }

bdi {
  flex: 1;
  color: var(--muted);
  font: 14px/1.45 ui-monospace, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.path { align-items: flex-start; margin-top: 14px; }
.path + .path { margin-top: 8px; }
.path svg { flex: none; margin-top: 2px; color: var(--subtle); }
</style>
