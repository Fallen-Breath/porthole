<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { readDiff, type Change, type Comparison, type DiffScope, type DiffSide, type Repository } from '../api/git'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'

const props = defineProps<{ repository: Repository; scope: DiffScope; change: Change }>()
const emit = defineEmits<{ close: []; failed: [reason: string] }>()
const { t } = useI18n()
const result = shallowRef<Comparison>()
const error = ref('')
const retry = ref(0)

const ready = computed(() => props.repository.access === 'trusted' &&
  (session.state === 'authenticated' || session.state === 'disabled'))

watch([() => props.change, ready, retry], async ([change, active], [previous, wasActive], cleanup) => {
  // Restoring access reloads the list. Wait for its new entry before comparing again.
  if (!active || (wasActive === false && previous === change)) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  error.value = ''
  result.value = undefined
  const diff = await readDiff(props.repository, props.scope, change.path, controller.signal)
  if (controller.signal.aborted) return
  if (typeof diff === 'string') {
    if (diff !== 'unauthenticated') error.value = diff === 'readFailed' ? 'diffFailed' : diff
    emit('failed', diff)
  } else {
    result.value = diff
  }
}, { immediate: true })

function label(side: DiffSide) {
  if (side.source === 'head' && !side.commit) return t('git.unborn')
  const version = (side.mode === '160000' ? side.id : side.commit || side.id)?.slice(0, 8)
  const source = t('git.diff.' + side.source)
  return version ? source + ' ' + version : source
}

const patch = computed(() => result.value?.hunks.map(h => {
  const header = `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n`
  return header + h.lines.map(line => line.endsWith('\n') ? line : line + '\n\\ No newline at end of file\n').join('')
}).join(''))
</script>

<template>
  <div class="diff">
    <button class="float-right text-(--accent)" @click="emit('close')">
      {{ t(result || error ? 'common.close' : 'common.cancel') }}
    </button>
    <template v-if="result">
      <p>{{ t('git.' + scope) }}</p>
      <p v-if="result.old.path !== result.new.path">
        <bdi>{{ displayPath(result.old.path) }}</bdi> → <bdi>{{ displayPath(result.new.path) }}</bdi>
      </p>
      <p>{{ label(result.old) }} → {{ label(result.new) }}</p>
      <p v-if="result.old.mode !== result.new.mode || result.new.mode === '120000'">
        {{ result.old.mode || '–' }} → {{ result.new.mode || '–' }}
      </p>
      <template v-if="result.kind === 'text'">
        <p>+{{ result.added }} −{{ result.deleted }}</p>
        <pre v-if="patch" dir="ltr">{{ patch }}</pre>
      </template>
      <p v-else>{{ t('git.diff.' + result.kind) }}</p>
    </template>
    <p v-else-if="repository.access !== 'trusted'">{{ t('git.error.untrusted') }}</p>
    <button v-else-if="session.state === 'expired'" class="retry" @click="session.requestLogin">
      {{ t('auth.signInAgain') }}
    </button>
    <p v-else-if="error" role="alert">
      {{ t('git.error.' + error) }}
      <button v-if="error !== 'gone'" class="retry" @click="retry++">{{ t('common.retry') }}</button>
    </p>
    <p v-else role="status">{{ t('git.diff.loading') }}</p>
  </div>
</template>

<style scoped>
.diff { padding: 6px; border: 1px dashed var(--temporary-color); font-size: 13px; overflow-wrap: anywhere; }
pre { clear: both; max-height: 55dvh; overflow: auto; background: var(--soft); }
</style>
