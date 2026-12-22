<script setup lang="ts">
import {
  ChevronDown, FolderGit2, GitBranch, GitCommitHorizontal, LoaderCircle, RefreshCw, ShieldQuestionMark,
} from '@lucide/vue'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import RefreshMenu from '../RefreshMenu.vue'
import type { Head, Repository, TrustStatus } from '../api/git'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'
import { modifiedDate } from '../files/display'
import ChangeList from './ChangeList.vue'
import type { ListSnapshot } from './changeRows'
import OwnershipDialog from './OwnershipDialog.vue'
import type { useRepositories } from './repositories'
import type { ChangeTarget } from './reviewOrder'
import type { ChangeCount } from './status'
import TrustDialog from './TrustDialog.vue'

const props = defineProps<{
  git: ReturnType<typeof useRepositories>
  visible: boolean
  initial?: { root: string; list?: ListSnapshot }
}>()
const emit = defineEmits<{ open: [repository: Repository, target: ChangeTarget] }>()
const { t, locale } = useI18n()
const {
  actualFolder, repositories, parent, select, selected, scanning, discoveryError, incomplete, refresh, refreshing,
  directories, saved, trustError, retryLookup, workspace,
} = props.git
const { status, summary, countFor, error: statusError, reading, retry } = workspace

const choosing = ref(false)
const list = useTemplateRef('list')
const initial = shallowRef(props.initial)
watch(() => selected.value?.root, root => {
  if (root && root !== initial.value?.root) initial.value = undefined
})
const dialog = shallowRef<{ repository?: Repository; after?: (repo?: Repository) => void }>()
defineExpose({
  snapshot: () => list.value?.snapshot() ?? initial.value?.list,
  requestTrust(repository: Repository, after: (repo?: Repository) => void) {
    dialog.value = { repository, after }
  },
})
const exception = shallowRef<Repository>()
const current = computed(() => selected.value?.access === 'untrusted' && !status.value ? undefined : selected.value)
const groups = computed(() => [
  { parent: false, items: repositories.value },
  { parent: true, items: parent.value ? [parent.value] : [] },
])
const repositoryCount = computed(() => repositories.value.length + Number(!!parent.value))
const canSwitch = computed(() => repositoryCount.value > 1)
const head = computed(() => status.value?.head)
const currentHead = computed(() => head.value ?? selected.value)
const currentRef = computed(() => currentHead.value && refLabel(currentHead.value))
const failed = computed(() => trustError.value || discoveryError.value)
const stale = computed(() => !!statusError.value || !!failed.value || current.value?.access !== 'trusted')
const clean = computed(() => !stale.value && summary.value?.count === 0 && !summary.value.partial)
const statusFailure = computed(() => {
  if (selected.value?.access === 'unavailable') return t('git.error.metadata')
  const error = statusError.value
  if (!error || error === failed.value) return ''
  // A branch or detached HEAD from discovery can still be visible before the first Git read.
  const offline = error === 'connection' || error === 'unavailable'
  return failureMessage(error, !!status.value?.updated || (offline && !status.value && !!currentRef.value))
})
watch(() => props.visible, visible => { if (!visible) choosing.value = false })

function failureMessage(error: string, hasResult: boolean) {
  const reason = t('git.error.' + error)
  return hasResult ? t('git.stale', { reason }) : reason
}

function name(repo: Repository) {
  return displayPath(repo.path.split('/').pop() || '/')
}

function refLabel(info: Head) {
  return info.branch || (info.commit ? 'HEAD ' + info.commit.slice(0, 8) : '')
}

function headFor(repo: Repository) {
  return repo === selected.value && head.value ? head.value : repo
}

function countLabel(summary: ChangeCount) {
  if (summary.partial && !summary.count) return t('git.partialCount')
  return t(summary.partial ? 'git.loaded' : 'git.files', summary.count)
}

function repositoryLabel(repo: Repository) {
  if (repo.access !== 'trusted') return t('git.' + repo.access)
  const summary = countFor(repo)
  if (summary) return countLabel(summary)
  if (selected.value === repo && reading.value) return t('git.loading')
}

function choose(repo: Repository) {
  if (repo.access === 'untrusted') {
    dialog.value = { repository: repo }
    return
  }
  select(repo)
  choosing.value = false
}

function trustSaved(result: TrustStatus) {
  saved(result)
  if (result.repository) {
    choosing.value = false
    closeDialog(result.repository)
  }
}

function closeDialog(repo?: Repository) {
  const after = dialog.value?.after
  dialog.value = undefined
  after?.(repo)
}
</script>

<template>
  <section class="changes density-aware" :aria-label="t('git.changes')">
    <header>
      <button v-if="current && canSwitch" class="current toolbar-button"
              :aria-expanded="choosing" @click="choosing = !choosing">
        <FolderGit2 :size="18" />
        <bdi class="truncate">{{ name(current) }}</bdi>
        <ChevronDown :size="16" :class="{ flip: choosing }" />
      </button>
      <h2 v-else-if="current" class="current">
        <FolderGit2 :size="18" />
        <bdi class="truncate">{{ name(current) }}</bdi>
      </h2>
      <h2 v-else>{{ t('git.choose') }}</h2>
      <PopoverRoot v-if="visible">
        <PopoverTrigger class="toolbar-button ml-auto" :aria-busy="refreshing"
                        :title="t('workspace.refreshOptions')" :aria-label="t('workspace.refreshOptions')">
          <RefreshCw :size="17" :class="{ 'animate-spin': refreshing }" />
        </PopoverTrigger>
        <RefreshMenu :label="t(current && !choosing ? 'git.refresh' : 'git.refreshRepositories')"
                     :busy="refreshing" @refresh="refresh">
          <p v-if="status?.updated && !choosing" class="px-2.5 pb-1 text-[13px] text-(--muted)">
            {{ t('git.updated', { time: new Date(status.updated).toLocaleTimeString(locale) }) }}
          </p>
        </RefreshMenu>
      </PopoverRoot>
      <button class="toolbar-button shrink-0" @click="dialog = {}">{{ t('git.directories') }}</button>
    </header>
    <div class="feedback">
      <div v-if="failed || incomplete" class="folder-error" role="status">
        <span>{{ failed ? failureMessage(failed, repositoryCount > 0) : t('git.incomplete') }}</span>
        <button :aria-disabled="refreshing" @click="retryLookup">{{ t('common.retry') }}</button>
      </div>
      <template v-if="current && !choosing">
        <div v-if="current.access === 'untrusted'" class="trust">
          <button class="primary-button" @click="choose(current)">
            <ShieldQuestionMark :size="18" />{{ t('git.trustAgain') }}
          </button>
        </div>
        <div v-else-if="statusFailure" class="folder-error" role="alert">
          <span>{{ statusFailure }}</span>
          <button :aria-disabled="refreshing" @click="refresh">{{ t('common.retry') }}</button>
          <button v-if="current.access === 'trusted' && statusError === 'ownership'"
                  @click="exception = current">{{ t('git.exception.add') }}</button>
        </div>
        <p v-if="status?.updated && stale" class="hint">
          {{ t('git.updated', { time: modifiedDate.format(status.updated) }) }}
        </p>
      </template>
    </div>
    <div class="panels">
      <div v-if="!current || choosing" class="content">
        <template v-for="group in groups" :key="String(group.parent)">
          <h3 v-if="group.parent && group.items.length">{{ t('git.parent') }}</h3>
          <ul v-if="group.items.length">
            <li v-for="repo in group.items" :key="repo.path">
              <button class="repo" :aria-current="selected?.path === repo.path || undefined" @click="choose(repo)">
                <span class="name">
                  <FolderGit2 :size="18" />
                  <bdi>{{ name(repo) }}</bdi>
                  <span v-if="group.parent && selected !== repo" class="ml-auto text-sm text-(--accent)">
                    {{ t('git.associate') }}
                  </span>
                </span>
                <bdi class="path">{{ displayPath(repo.path) }}</bdi>
                <span class="details">
                  <template v-if="refLabel(headFor(repo))">
                    <GitBranch v-if="headFor(repo).branch" :size="14" />
                    <GitCommitHorizontal v-else :size="14" />
                    <bdi>{{ refLabel(headFor(repo)) }}</bdi>
                  </template>
                  <span class="status">{{ repositoryLabel(repo) }}</span>
                </span>
              </button>
            </li>
          </ul>
        </template>
        <div v-if="!repositoryCount && !failed && !incomplete && session.state !== 'expired'" class="empty">
          <LoaderCircle v-if="scanning" :size="20" class="animate-spin" />
          <template v-else>
            <FolderGit2 :size="32" />
            <p>{{ t('git.none') }}</p>
            <button class="retry" @click="refresh">{{ t('git.rescan') }}</button>
          </template>
        </div>
      </div>

      <ChangeList v-if="current" ref="list" :key="current.root" class="content" :class="{ concealed: choosing }"
                  :initial="initial?.root === current.root ? initial?.list : undefined"
                  :repository="current" :folder="actualFolder" :status="status" :clean="clean"
                  :loading="reading && !status?.updated" @open="(repo, target) => emit('open', repo, target)">
        <template v-if="summary" #count="{ matches }">
          <template v-if="matches !== undefined && summary.count">
            <span v-if="summary.partial" class="block">{{ t('git.matched', matches) }}</span>
            <template v-else>{{ matches }} / </template>
          </template>
          {{ countLabel(summary) }}
        </template>
        <bdi class="path">{{ displayPath(current.path) }}</bdi>
        <bdi v-if="current.root && current.path !== current.root" class="path">→ {{ displayPath(current.root) }}</bdi>
        <div v-if="currentHead && currentRef" class="details head">
          <GitBranch v-if="currentHead.branch" :size="16" />
          <GitCommitHorizontal v-else :size="16" />
          <bdi>{{ currentRef }}</bdi>
          <code v-if="currentHead.branch && currentHead.commit" :title="currentHead.commit">
            {{ currentHead.commit.slice(0, 8) }}
          </code>
          <span v-else-if="head && !head.commit" class="status">{{ t('git.unborn') }}</span>
        </div>
        <p v-if="reading && !status" class="hint" role="status">{{ t('git.loading') }}</p>
        <p v-else-if="status?.incomplete && (!reading || status.updated)" class="hint" role="status">
          {{ t('git.partial') }}
        </p>
      </ChangeList>
    </div>

    <TrustDialog v-if="dialog" :repository="dialog.repository" :directories="directories"
                 @close="closeDialog()" @saved="trustSaved" />
    <OwnershipDialog v-if="exception" :repository="exception" @close="exception = undefined"
                     @saved="exception = undefined; retry()" />
  </section>
</template>

<style scoped>
.changes {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--surface);
}

header, .details, .name {
  display: flex;
  align-items: center;
  gap: 6px;
}

header {
  flex: none;
  min-height: var(--workspace-bar-height);
  padding-inline: 4px;
  gap: 2px;
  border-bottom: 1px solid var(--border);
}

.toolbar-button[data-state="open"] {
  color: var(--accent);
  background: var(--soft);
}

h2, .current {
  min-width: 0;
  color: var(--ink);
  font-size: 15px;
  font-weight: 630;
}

h2 { padding-left: 12px; }
h2.current { display: flex; align-items: center; gap: 8px; padding-inline: var(--control-padding); }
.current svg { color: var(--muted); }
.current[aria-expanded="true"] { background: var(--soft); }
.flip { transform: rotate(180deg); }

.feedback {
  flex: none;
  max-height: 45%;
  overflow: auto;
  padding-inline: 16px;
  font-size: 14px;
}

.panels {
  position: relative;
  flex: 1;
  min-height: 0;
}

.content {
  position: absolute;
  inset: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  font-size: 14px;
  padding: 6px 16px;
}

.content.change-list { padding: 0; }
.concealed { visibility: hidden; }

svg { flex-shrink: 0; }
h3 { margin: 14px 0 5px; font-size: 13px; color: var(--muted); font-weight: 600; }
li + li { border-top: 1px solid var(--border); }

.repo {
  display: block;
  width: calc(100% + 14px);
  margin-inline: -7px;
  padding: var(--row-padding) 8px;
  border-radius: 10px;
  text-align: left;
  overflow-wrap: anywhere;
}

.name { gap: 9px; font-size: 15px; font-weight: 600; }
.name svg { color: var(--subtle); }
.repo[aria-current] { background: var(--selected); }
.repo[aria-current] .name { color: var(--accent); font-weight: 650; }

.path {
  display: block;
  margin-top: 4px;
  color: var(--muted);
  font: 12px/1.5 ui-monospace, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.details { margin-top: 4px; color: var(--muted); font-size: 13px; }
.details bdi { overflow-wrap: anywhere; }
.status { margin-left: auto; font-size: 12px; color: var(--muted); white-space: nowrap; }
.head { margin-block: 12px 16px; color: var(--ink); font-size: 14px; }
.head code { margin-left: auto; font-size: 13px; color: var(--muted); }
.hint { color: var(--muted); font-size: 13px; margin-block: 8px; }

.trust { padding-top: 8px; }
.trust button {
  --action-height: 44px;
  --action-gap: 20px;
  width: auto;
  padding-inline: 18px;
  font-size: 15px;
}

.empty { margin-top: 15%; text-align: center; color: var(--subtle); }
.empty svg { margin: 0 auto 10px; }
.folder-error { padding-inline: 0; }
.folder-error span { flex: 1 1 12em; }

@media (hover: hover) {
  .repo:not([aria-current]):hover { background: var(--soft); color: var(--accent); }
}
</style>
