<script setup lang="ts">
import { ChevronUp, Ellipsis, Folder, LoaderCircle, Plus, TriangleAlert, X } from '@lucide/vue'
import { DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { changeTrust, type Repository, type TrustedDirectory, type TrustScope, type TrustStatus } from '../api/git'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'
import { DialogContent } from '../overlays'

const props = defineProps<{ repository?: Repository; directories?: TrustedDirectory[] }>()
const emit = defineEmits<{ close: []; saved: [result: TrustStatus] }>()
const { t } = useI18n()
const draft = ref<string>()
const adding = computed(() => draft.value !== undefined)
const relativePath = computed(() => !!draft.value && !draft.value.startsWith('/'))
const input = useTemplateRef('input')
const paths = shallowRef(props.repository?.required)
const parent = computed(() => {
  const first = paths.value?.[0]
  return first?.role === 'worktree' && first.path !== '/' ? parentOf(first.path) : undefined
})
const useParent = ref(false)
const chosenScope = ref<TrustScope>('self')
const scope = computed(() => useParent.value && chosenScope.value === 'self' ? 'children' : chosenScope.value)
const removing = shallowRef<TrustedDirectory>()
const confirming = computed(() => !!paths.value || !!removing.value)
const error = ref('')
const pending = shallowRef<AbortController>()
const saving = computed(() => confirming.value && !!pending.value)
let resumePreview = false

function parentOf(path: string) {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

function includesData(path: string) {
  const dir = parent.value
  if (!useParent.value || !dir) return false
  return path === dir || parentOf(path) === dir || (scope.value === 'subtree' && (dir === '/' || path.startsWith(dir + '/')))
}

function cancel() {
  pending.value?.abort()
  pending.value = undefined
  resumePreview = false
  error.value = ''
}

onScopeDispose(cancel)
watch(input, field => field?.focus())
watch(() => session.state, state => {
  if (state === 'expired' && pending.value) {
    pending.value.abort()
    pending.value = undefined
    if (confirming.value) error.value = 'unknown'
  } else if ((state === 'authenticated' || state === 'disabled') && resumePreview) {
    preview()
  }
})

function preview() {
  if (draft.value && !relativePath.value) void submit({ action: 'preview', path: draft.value })
}

function confirm() {
  if (removing.value) {
    void submit({ action: 'remove', path: removing.value.path })
  } else if (paths.value) {
    void submit({
      action: props.repository ? 'addRepository' : 'addDirectory',
      path: props.repository?.path ?? draft.value!,
      scope: scope.value,
      parent: useParent.value,
      confirmed: paths.value,
    })
  }
}

async function submit(change: Parameters<typeof changeTrust>[0]) {
  if (pending.value) return
  error.value = ''
  // A manual path lookup may resume after login. Never repeat a write.
  resumePreview = change.action === 'preview'
  if (session.state === 'expired') return session.requestLogin()
  const controller = new AbortController()
  pending.value = controller
  const result = await changeTrust(change, controller.signal)
  if (controller.signal.aborted) return
  pending.value = undefined
  if (result === 'unauthenticated') return session.requestLogin()
  resumePreview = false
  if (typeof result === 'string') {
    error.value = result === 'connection' && change.action !== 'preview' ? 'unknown' : result
    return
  }
  if ('preview' in result) {
    const first = result.preview[0]!
    if (first.role === 'directory') {
      chosenScope.value = props.directories?.find(dir => dir.path === first.path)?.scope ?? 'self'
    } else if (first.role !== 'worktree' || first.path !== paths.value?.[0]?.path) {
      useParent.value = false
      chosenScope.value = 'self'
    }
    paths.value = result.preview
    if (result.changed) error.value = 'scopeChanged'
    return
  }
  emit('saved', result)
  if (change.action === 'addDirectory') draft.value = undefined
  back()
}

function back() {
  if (props.repository) return emit('close')
  cancel()
  paths.value = undefined
  removing.value = undefined
}
</script>

<template>
  <DialogRoot open @update:open="open => { if (!open && !saving) emit('close') }">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog panel location-dialog trust-dialog" :aria-describedby="undefined">
        <div class="panel-body">
          <div class="flex items-center justify-between">
            <DialogTitle>{{ t(removing ? 'git.revokeTitle' : paths ? 'git.confirmTitle' : 'git.directories') }}</DialogTitle>
            <button v-if="!confirming" class="toolbar-button ml-auto" :aria-expanded="adding"
                    :title="t(adding ? 'common.cancel' : 'git.add')" :aria-label="t(adding ? 'common.cancel' : 'git.add')"
                    @click="cancel(); draft = adding ? undefined : ''">
              <component :is="adding ? ChevronUp : Plus" :size="20" />
            </button>
            <DialogClose v-if="!removing" class="toolbar-button -mr-3" :disabled="saving" :aria-label="t('common.close')">
              <X :size="20" />
            </DialogClose>
          </div>
          <template v-if="removing">
            <bdi class="mt-2 block">{{ displayPath(removing.path) }}</bdi>
            <p>{{ t('git.scope.' + removing.scope) }}</p>
          </template>
          <template v-else-if="paths">
            <template v-for="{ path, role } in paths" :key="path">
              <template v-if="role === 'worktree' || role === 'directory'">
                <div v-if="parent" class="segmented-control targets" role="radiogroup" :aria-label="t('git.trustTarget')">
                  <label v-for="option in (['worktree', 'parent'] as const)" :key="option">
                    <input type="radio" name="trust-target" :value="option" :checked="useParent === (option === 'parent')"
                           :disabled="saving" @change="useParent = option === 'parent'">
                    {{ t('git.role.' + option) }}
                  </label>
                </div>
                <div class="target-path">
                  <bdi v-for="target in parent ? [path, parent] : [path]" :key="target"
                       :class="{ invisible: target !== (useParent ? parent : path) }">
                    <span v-for="(part, i) in displayPath(target).split('/')" :key="i">{{ i ? '/' : '' }}{{ part }}</span>
                  </bdi>
                </div>
                <div class="scopes" role="radiogroup" :aria-label="t('git.trustScope')">
                  <label v-for="option in (['self', 'children', 'subtree'] as const)" :key="option">
                    <input type="radio" name="trust-scope" :value="option" :checked="scope === option"
                           :disabled="saving || (useParent && option === 'self')" @change="chosenScope = option">
                    {{ t('git.scope.' + option) }}
                    <svg class="scope-tree" viewBox="0 0 108 40" stroke="currentColor" stroke-width="1.3"
                         fill="none" aria-hidden="true">
                      <Folder y="11" :size="18" />
                      <g :class="{ outside: option === 'self' }">
                        <path d="M18 20H26M34 10H26V30H34" />
                        <Folder v-for="y in [1, 21]" :key="y" x="35" :y="y" :size="18" />
                      </g>
                      <g :class="{ outside: option !== 'subtree' }">
                        <path d="M54 10H70M54 30H70" />
                        <template v-for="y in [1, 21]" :key="y">
                          <Folder x="71" :y="y" :size="18" />
                          <Ellipsis x="90" :y="y" :size="18" />
                        </template>
                      </g>
                    </svg>
                  </label>
                </div>
              </template>
              <div v-else class="path">
                <div class="path-title">
                  <span>{{ t('git.role.' + role) }}</span>
                  <span class="depth">{{ t(includesData(path) ? 'git.included' : 'git.scope.self') }}</span>
                </div>
                <bdi class="block">{{ displayPath(path) }}</bdi>
              </div>
            </template>
            <p class="coverage">{{ t('git.coverage') }}</p>
            <p class="risk"><TriangleAlert :size="17" aria-hidden="true" />{{ t('git.risk') }}</p>
          </template>
          <template v-else>
            <form v-if="adding" @submit.prevent="preview">
              <input ref="input" v-model="draft" :placeholder="t('files.picker.absolutePath')"
                     :aria-label="t('files.picker.absolutePath')" :aria-invalid="relativePath" @input="cancel"
                     autocomplete="off" autocapitalize="off" autocorrect="off" :spellcheck="false">
              <button class="toolbar-button relative shrink-0" :disabled="!draft || relativePath || !!pending">
                <LoaderCircle v-if="pending" class="absolute animate-spin" :size="16" />
                <span :class="{ invisible: !!pending }">{{ t('git.add') }}</span>
              </button>
            </form>
            <p v-if="relativePath" class="error" role="alert">{{ t('files.error.invalidPath') }}</p>
            <ul v-if="directories?.length">
              <li v-for="dir in directories" :key="dir.path">
                <div class="min-w-0 flex-1">
                  <bdi class="block">{{ displayPath(dir.path) }}</bdi>
                  <span class="depth">{{ t('git.scope.' + dir.scope) }}</span>
                </div>
                <button class="toolbar-button" @click="cancel(); removing = dir">{{ t('git.revoke') }}</button>
              </li>
            </ul>
            <p v-else-if="!directories || !adding">{{ t(directories ? 'git.noTrust' : 'git.trustUnavailable') }}</p>
          </template>
          <p v-if="error" class="error" role="alert">{{ t('git.error.' + error) }}</p>
          <footer v-if="confirming">
            <button class="secondary-button" :disabled="saving" @click="back">{{ t('common.cancel') }}</button>
            <button v-if="session.state === 'expired'" class="primary-button"
                    @click="session.requestLogin()">{{ t('auth.signInAgain') }}</button>
            <button v-else class="primary-button" :disabled="saving" @click="confirm">
              {{ t(removing ? 'git.revoke' : 'git.trust') }}
            </button>
          </footer>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
form, li {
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
p { color: var(--muted); margin-top: 14px; font-size: 14px; }
.coverage { border-top: 1px solid var(--border); padding-top: 12px; font-size: 13px; }
.risk { display: flex; gap: 8px; margin-top: 9px; color: var(--ink); }
.risk svg { flex: none; margin-top: 2px; color: var(--warning); }
.error { color: var(--error); }
ul { margin-top: 14px; }
li { padding: 6px 0; border-top: 1px solid var(--border); }
li button { flex-shrink: 0; margin-right: -10px; }
li bdi { color: var(--ink); }

bdi {
  color: var(--muted);
  font: 14px/1.45 ui-monospace, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.path { margin-top: 6px; }
.scopes + .path { border-top: 1px solid var(--border); margin-top: 11px; padding-top: 14px; }
.path + .path { margin-top: 12px; }
.path-title {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 2px;
  gap: 4px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
}

.depth { font-size: 13px; color: var(--muted); font-weight: 400; }

.targets { margin-top: 9px; font-size: 14px; }
.targets label { min-height: 38px; }

/* Let both paths share one cell so swapping them doesn't move the controls. */
.target-path { display: grid; align-items: center; margin-top: 13px; }
.target-path bdi { grid-area: 1 / 1; min-width: 0; }
.target-path span:last-child { color: var(--ink); font-weight: 600; }

.scopes { margin-top: 6px; font-size: 14px; }
.scopes label {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  cursor: pointer;
}

.scopes input {
  appearance: none;
  width: 16px;
  height: 16px;
  flex: none;
  border-radius: 50%;
  border: 1px solid var(--subtle);
}

.scopes input:checked { border: 5px solid var(--accent); }
.scopes input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.scopes label:has(:checked) { color: var(--accent); font-weight: 600; }
.scopes label:has(:disabled) { cursor: default; opacity: .45; }

.scope-tree {
  flex: none;
  margin-left: auto;
  width: min(104px, 32%);
  color: var(--subtle);
}

.scopes input:checked ~ .scope-tree { color: var(--accent); }
.scope-tree svg { fill: currentColor; stroke-width: 1.7; }
.scope-tree .outside { color: color-mix(in srgb, var(--subtle) 40%, var(--border)); }
.scope-tree .outside svg { fill: none; }
.scope-tree .outside path { stroke-dasharray: 3 2; }
</style>
