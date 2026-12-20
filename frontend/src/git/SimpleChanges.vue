<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Change } from '../api/git'
import { displayPath } from '../files/directory'
import type { WorkspaceStatus } from './status'

const props = defineProps<{ status: WorkspaceStatus; partial: boolean }>()
const { t } = useI18n()
const view = ref<'grouped' | 'all'>('grouped')
const limit = ref(100)
const groups = computed(() => {
  const sections: { key: string; files: Change[] }[] = view.value === 'all' ? [{ key: 'all', files: [...props.status.files.values()] }]
    : (['conflicts', 'unstaged', 'staged', 'untracked'] as const).map(key => ({ key, files: props.status[key] }))
  sections.push({ key: 'untrackedFolders', files: props.status.untrackedFolders }, { key: 'modules', files: props.status.modules })
  return sections.filter(group => group.files.length)
})

function kinds(c: Change) {
  if (c.conflict) return ['!']
  return [...new Set([c.staged, c.unstaged, c.untracked ? 'U' : undefined].filter(Boolean))]
}
</script>

<template>
  <fieldset class="temporary">
    <legend class="px-1 text-sm font-bold">{{ t('git.temporary') }}</legend>
    <div v-if="status.files.size" class="summary">
      <span>{{ t(partial ? 'git.loaded' : 'git.files', status.files.size) }}</span>
      <div class="segmented-control">
        <label><input v-model="view" type="radio" value="grouped">{{ t('git.grouped') }}</label>
        <label><input v-model="view" type="radio" value="all">{{ t('git.all') }}</label>
      </div>
    </div>
    <p v-else-if="!partial && !groups.length" class="clean">{{ t('git.clean') }}</p>
    <section v-for="group in groups" :key="group.key">
      <h3 v-if="group.key !== 'all'">{{ t('git.' + group.key) }} <span>{{ group.files.length }}</span></h3>
      <ul>
        <li v-for="c in group.files.slice(0, limit)" :key="c.path">
          <div class="path">
            <template v-if="c.original">
              <bdi>{{ displayPath(c.original) }}</bdi> →
            </template>
            <bdi>{{ displayPath(c.path) }}</bdi>
            <small v-if="c.submodule">
              <code>{{ c.submodule.head?.slice(0, 8) || '–' }}</code>
              <template v-if="c.staged"> → <code>{{ c.submodule.index?.slice(0, 8) || '–' }}</code></template>
              {{ t('git.module.' + c.submodule.checkout) }}
            </small>
          </div>
          <span v-for="kind in kinds(c)" :key="kind" class="git-mark" :data-kind="kind">
            {{ t('git.kind.' + kind) }}
          </span>
        </li>
      </ul>
      <button v-if="group.files.length > limit" class="toolbar-button" @click="limit += 100">
        {{ t('git.more') }}
      </button>
    </section>
  </fieldset>
</template>

<style scoped>
.temporary {
  --temporary-color: light-dark(#bc009d, #ff70e8);
  min-width: 0;
  margin-inline: -8px;
  padding: 4px 6px 6px;
  border: 2px solid var(--temporary-color);
}

legend { color: var(--temporary-color); }

.summary, li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.summary, .clean { color: var(--muted); font-size: 13px; }
.segmented-control { width: 46%; min-width: 122px; }
section { margin-block: 12px; }
h3 { font-size: 13px; font-weight: 620; color: var(--muted); }
h3 span { margin-left: 4px; font-variant-numeric: tabular-nums; }
li { padding-block: calc(var(--row-padding) * .8); }
li + li { border-top: 1px solid var(--border); }
.path { flex: 1; overflow-wrap: anywhere; white-space: pre-wrap; }
small { display: block; font-size: 12px; color: var(--muted); }
.git-mark { font: 550 12px/1.5 system-ui, sans-serif; }
button { color: var(--accent); }
</style>
