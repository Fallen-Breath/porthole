<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Change, DiffScope, Repository } from '../api/git'
import { displayPath } from '../files/directory'
import SimpleDiff from './SimpleDiff.vue'
import type { WorkspaceStatus } from './status'

const props = defineProps<{ repository: Repository; status: WorkspaceStatus; countLabel: string; clean: boolean }>()
defineEmits<{ failed: [reason: string] }>()
const { t } = useI18n()
const view = ref<'grouped' | 'all'>('grouped')
const opened = ref<{ scope: DiffScope; file: string }>()
watch(view, () => { opened.value = undefined })

function toggle(scope: string, file: string) {
  if (scope !== 'all' && scope !== 'unstaged' && scope !== 'staged' && scope !== 'untracked') return
  opened.value = opened.value?.scope === scope && opened.value.file === file ? undefined : { scope, file }
}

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
  <fieldset v-if="groups.length || clean" class="temporary">
    <legend class="px-1 text-sm font-bold">{{ t('git.temporary') }}</legend>
    <div v-if="status.files.size" class="summary">
      <span>{{ countLabel }}</span>
      <div class="segmented-control">
        <label><input v-model="view" type="radio" value="grouped">{{ t('git.grouped') }}</label>
        <label><input v-model="view" type="radio" value="all">{{ t('git.all') }}</label>
      </div>
    </div>
    <p v-else-if="clean" class="clean">{{ t('git.clean') }}</p>
    <section v-for="group in groups" :key="group.key">
      <h3 v-if="group.key !== 'all'">{{ t('git.' + group.key) }} <span>{{ group.files.length }}</span></h3>
      <ul>
        <li v-for="c in group.files.slice(0, limit)" :key="c.path">
          <button class="entry" :disabled="!!c.conflict || group.key === 'modules' || group.key === 'untrackedFolders' || repository.access !== 'trusted'"
                  :aria-expanded="opened?.scope === group.key && opened.file === c.path" @click="toggle(group.key, c.path)">
            <span class="path">
              <template v-if="c.original">
                <bdi>{{ displayPath(c.original) }}</bdi> →
              </template>
              <bdi>{{ displayPath(c.path) }}</bdi>
              <small v-if="c.submodule">
                <code>{{ c.submodule.head?.slice(0, 8) || '–' }}</code>
                <template v-if="c.staged"> → <code>{{ c.submodule.index?.slice(0, 8) || '–' }}</code></template>
                {{ t('git.module.' + c.submodule.checkout) }}
              </small>
            </span>
            <span v-for="kind in kinds(c)" :key="kind" class="git-mark" :data-kind="kind">
              {{ t('git.kind.' + kind) }}
            </span>
          </button>
          <SimpleDiff v-if="opened && opened.scope === group.key && opened.file === c.path && !c.conflict"
                      :repository="repository" :scope="opened.scope" :change="c"
                      @failed="$emit('failed', $event)" @close="opened = undefined" />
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

.summary, .entry {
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
.entry { width: 100%; padding-block: calc(var(--row-padding) * .8); text-align: left; }
.entry[aria-expanded="true"] { color: var(--accent); }
li + li { border-top: 1px solid var(--border); }
.path { flex: 1; overflow-wrap: anywhere; white-space: pre-wrap; }
small { display: block; font-size: 12px; color: var(--muted); }
.git-mark { font: 550 12px/1.5 system-ui, sans-serif; }
.toolbar-button { color: var(--accent); }
</style>
