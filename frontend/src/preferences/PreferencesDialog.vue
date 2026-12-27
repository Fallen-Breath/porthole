<script setup lang="ts">
import { Archive, ArrowLeft, BookOpen, ChevronRight, FileCode, FolderOpen, GitBranch, Palette, RotateCcw, Search, Settings2, X } from '@lucide/vue'
import { DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, defineAsyncComponent, h, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { DialogContent } from '../overlays'
import ReaderLoading from '../reader/ReaderLoading.vue'
import { views } from '../reader/loadViews'
import { codeThemes, tabWidths, whitespaceModes, wrapIndents } from '../reader/reader'
import { tabLimit } from '../tabs/panes'
import { autoRefresh, currentLocale, language, languageNames, locales } from '.'
import AppearanceSettings from './AppearanceSettings.vue'
import AssociationSettings from './AssociationSettings.vue'
import CheckSetting from './CheckSetting.vue'
import DropdownSetting from './DropdownSetting.vue'
import FileSettings from './FileSettings.vue'
import FontSetting from './FontSetting.vue'
import GitSettings from './GitSettings.vue'
import NumberSetting from './NumberSetting.vue'
import ResetConfirmation from './ResetConfirmation.vue'
import SettingName from './SettingName.vue'
import TabSettings from './TabSettings.vue'
import { groups, modifiedSettings, settings, type Group, type SettingsEntry } from './settings'

// The JSON editor and language list should not load with the application entry.
const Backups = defineAsyncComponent({
  loader: () => import('./Backups.vue'),
  loadingComponent: () => h(ReaderLoading, { failed: false }),
  errorComponent: () => h(ReaderLoading, { failed: true }),
})

const props = defineProps<{ entry: SettingsEntry }>()
const emit = defineEmits<{ close: []; tabLimit: [limit: number] }>()
const { t } = useI18n()
const icons = {
  appearance: Palette, general: Settings2, files: FolderOpen, reading: BookOpen,
  associations: FileCode, search: Search, changes: GitBranch,
}

const media = matchMedia('(min-width: 48rem)')
const wide = ref(media.matches)
const active = ref<Group | 'backup' | undefined>(typeof props.entry === 'object' ? 'general'
  : props.entry === 'associations' ? 'associations' : wide.value ? 'appearance' : undefined)
const heading = useTemplateRef('heading')
const body = useTemplateRef('body')
const backButton = useTemplateRef('backButton')
const navigation = useTemplateRef('navigation')
const tabSettings = useTemplateRef('tabSettings')
const resetScope = ref<Group | 'all'>()
const changes = computed(() => groups.map(group => ({ group, items: modifiedSettings(group) }))
  .filter(section => section.items.length))
const pending = computed(() => changes.value.filter(({ group }) => resetScope.value === 'all' || resetScope.value === group))

const summary = computed(() => pending.value.map(({ group, items }) => ({
  group, items: items.map(item => ({ title: item.title, before: item.current, after: item.initial })),
})))

// After a reset here or in another tab, the disabled trigger cannot take focus back.
watch(pending, sections => {
  if (!resetScope.value || sections.length) return
  resetScope.value = undefined
  nextTick(() => heading.value?.focus({ preventScroll: true }))
})

function setLimit(value: number) {
  tabSettings.value?.cancel()
  emit('tabLimit', value)
}

function applyReset() {
  for (const { items } of pending.value) {
    for (const item of items) {
      if (item === settings.reading.tabLimit) setLimit(tabLimit.defaultValue)
      else item.reset()
    }
  }
}

function focusInitial() {
  const { entry } = props
  if (typeof entry === 'object') {
    const target = autoRefresh.value ? entry.kind : 'all'
    const row = body.value?.querySelector(`[data-refresh="${target}"]`)
    if (entry.focusControl) return row?.querySelector('input')?.focus()
    row?.scrollIntoView({ block: 'nearest' })
    row?.classList.add('highlight')
  }
  heading.value?.focus({ preventScroll: true })
}

function resize() {
  wide.value = media.matches
  if (wide.value) active.value ??= 'appearance'
}
media.addEventListener('change', resize)
onUnmounted(() => media.removeEventListener('change', resize))

function select(group: Group | 'backup') {
  active.value = group
  if (!wide.value) nextTick(() => backButton.value?.focus())
}

function back() {
  const previous = active.value
  active.value = undefined
  nextTick(() => navigation.value?.querySelector<HTMLButtonElement>(`[data-group="${previous}"]`)?.focus())
}
</script>

<template>
  <DialogRoot open @update:open="emit('close')">
    <DialogPortal>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent class="dialog preferences" :class="{ wide }" :aria-describedby="undefined"
                     @open-auto-focus.prevent="focusInitial"
                     :on-back="!wide && active ? back : undefined">
        <header ref="heading" tabindex="-1">
          <button v-if="!wide && active" ref="backButton" class="toolbar-button" :aria-label="t('common.back')" @click="back">
            <ArrowLeft :size="20" />
          </button>
          <DialogTitle>{{ !wide && active ? t('preferences.' + active) : t('preferences.title') }}</DialogTitle>
          <h3 v-if="wide">{{ t('preferences.' + active) }}</h3>
          <div class="flex-1" />
          <button v-if="active && active !== 'backup'" class="toolbar-button reset-group" :disabled="!changes.some(item => item.group === active)"
                  :aria-label="t('preferences.resetGroup')" @click="resetScope = active">
            {{ t(wide ? 'preferences.resetGroup' : 'preferences.resetGroupShort') }}
          </button>
          <DialogClose class="toolbar-button" :aria-label="t('common.close')"><X :size="20" /></DialogClose>
        </header>
        <nav v-if="wide || !active" ref="navigation" :aria-label="t('preferences.title')">
          <button v-for="group in groups" :key="group" :data-group="group"
                  :aria-current="group === active ? 'page' : undefined" @click="select(group)">
            <component :is="icons[group]" :size="19" />
            <span class="flex-1">{{ t('preferences.' + group) }}</span>
            <template v-if="!wide">
              <span v-if="group === 'appearance'" class="text-sm text-(--muted)">{{ settings.appearance.theme.current }}</span>
              <span v-else-if="group === 'general'" class="text-sm text-(--muted)">{{ languageNames[currentLocale] }}</span>
              <span v-else-if="group === 'files' || group === 'changes'" class="text-sm text-(--muted)">
                {{ settings[group].view.current }}
              </span>
              <ChevronRight :size="17" />
            </template>
          </button>
          <div class="utilities">
            <button class="backup-entry" data-group="backup" :aria-current="active === 'backup' ? 'page' : undefined" @click="select('backup')">
              <Archive :size="19" /><span class="flex-1">{{ t('preferences.backup') }}</span><ChevronRight v-if="!wide" :size="17" />
            </button>
          </div>
          <div class="reset-all">
            <button :disabled="!changes.length" @click="resetScope = 'all'">
              <RotateCcw :size="17" />{{ t('preferences.resetAll') }}
            </button>
          </div>
        </nav>
        <div v-if="active" :key="active" ref="body" class="settings-body">
          <Backups v-if="active === 'backup'" @limit="setLimit" />
          <AppearanceSettings v-else-if="active === 'appearance'" />
          <template v-else-if="active === 'general'">
            <fieldset>
              <legend><SettingName :item="settings.general.language" /></legend>
              <label class="setting">
                {{ t('preferences.automatic') }}
                <input v-model="language" type="radio" name="language" value="auto">
              </label>
              <label v-for="code in locales" :key="code" class="setting" :lang="code">
                {{ languageNames[code] }}
                <input v-model="language" type="radio" name="language" :value="code">
              </label>
            </fieldset>
            <CheckSetting data-refresh="all" class="separate" :item="settings.general.autoRefresh" />
            <fieldset class="refresh-options" :aria-label="t('preferences.autoRefresh')" :disabled="!autoRefresh">
              <CheckSetting data-refresh="files" :item="settings.general.autoRefreshFiles" :label="t('preferences.filesAndFolders')" />
              <CheckSetting data-refresh="git" :item="settings.general.autoRefreshGit" :label="t('preferences.changes')" />
            </fieldset>
          </template>
          <FileSettings v-else-if="active === 'files'" />
          <template v-else-if="active === 'reading'">
            <figure class="reading-preview" :aria-label="t('preferences.preview')">
              <component v-if="views" :is="views.ReadingPreview" :wide />
              <ReaderLoading v-else :failed="views === null" />
            </figure>
            <NumberSetting :item="settings.reading.fontSize" unit="px" />
            <NumberSetting :item="settings.reading.lineHeight" />
            <DropdownSetting :item="settings.reading.codeTheme" :options="codeThemes" />
            <FontSetting />
            <DropdownSetting :item="settings.reading.tabWidth" :options="tabWidths" />
            <DropdownSetting :item="settings.reading.wrapIndent" :options="wrapIndents" />
            <DropdownSetting :item="settings.reading.whitespace" :options="whitespaceModes" />
            <CheckSetting :item="settings.reading.wrap" />
            <CheckSetting :item="settings.reading.diffWrap" />
            <CheckSetting :item="settings.reading.showIndentGuides" />
            <CheckSetting :item="settings.reading.showLineNumbers" />
            <CheckSetting :item="settings.reading.highlightSyntax" />
            <TabSettings ref="tabSettings" class="separate" @limit="emit('tabLimit', $event)" />
          </template>
          <AssociationSettings v-else-if="active === 'associations'" />
          <fieldset v-else-if="active === 'search'">
            <legend class="font-semibold">{{ t('preferences.searchScope') }}</legend>
            <CheckSetting :item="settings.search.includeHidden" />
            <CheckSetting :item="settings.search.useGitignore" />
          </fieldset>
          <GitSettings v-else-if="active === 'changes'" />
        </div>
        <ResetConfirmation v-if="resetScope" :scope="resetScope" :sections="summary"
                           @close="resetScope = undefined" @apply="applyReset" />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.preferences {
  --pad: clamp(16px, 5vw, 24px);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  font-size: 15px;
}

.preferences:not(.wide) {
  border: none;
  border-radius: 0;
}

.wide {
  --pad: 30px;
  --sidebar: clamp(184px, 22vw, 216px);
  grid-template-columns: var(--sidebar) minmax(0, 1fr);
  width: min(912px, 100% - 48px);
  height: min(636px, 100% - 36px);
}

header {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 61px;
  padding-inline: 10px;
  border-bottom: 1px solid var(--border);
  font-size: 18px;
  font-weight: 680;
}

header:focus { outline: none; }
header h2:first-child { padding-left: calc(var(--pad) - 10px); font-size: 20px; }
.wide header { min-height: 72px; padding-inline: 0 18px; gap: 0; }
.wide header h2:first-child {
  display: flex;
  align-self: stretch;
  align-items: center;
  flex: none;
  width: var(--sidebar);
  padding-left: 24px;
  background: var(--page);
  border-right: 1px solid var(--border);
}
.wide h3 { padding-left: var(--pad); font-size: 19px; }
.reset-group { color: var(--accent); margin-right: 4px; }
.wide .reset-group { margin-right: 12px; }
.reset-group:disabled { color: var(--subtle); }

nav, .settings-body {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}

nav { padding-inline: var(--pad); font-size: 16px; }
nav button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  min-height: 60px;
  text-align: left;
  font-weight: 500;
}
nav button + button { border-top: 1px solid var(--border); }
nav button svg { flex: none; color: var(--muted); }
.wide nav {
  display: flex;
  flex-direction: column;
  padding: 12px;
  background: var(--page);
  border-right: 1px solid var(--border);
  font-size: 15px;
}
.wide nav button {
  flex: none;
  padding-inline: 13px;
  margin-bottom: 4px;
  min-height: 44px;
  border: 0;
  border-radius: 9px;
}
.wide nav button[data-group] { padding-block: 6px; line-height: 1.35; }
nav button[aria-current] { color: var(--accent); background: var(--selected); }
nav button[aria-current] svg { color: inherit; }
.utilities { border-top: 1px solid var(--border); margin-top: 12px; padding-top: 5px; }
.wide .utilities { margin-top: auto; padding-top: 10px; }
.reset-all { margin-top: 2px; }
nav .backup-entry { line-height: 1.32; }
nav .reset-all button { font-size: 14px; color: var(--muted); min-height: 54px; }
.wide .reset-all button { min-height: 44px; margin: 0; }

.settings-body { container-type: inline-size; padding: 22px var(--pad) 28px; }
legend { margin-bottom: 10px; }
.settings-body :deep(.setting) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 52px;
  gap: 12px;
  cursor: pointer;
}
.settings-body :deep(.setting + .setting) { border-top: 1px solid var(--border); }
.settings-body :deep(.setting input) { flex: none; width: 18px; height: 18px; accent-color: var(--accent); cursor: pointer; }
.separate { margin-top: 12px; padding-top: 16px; border-top: 1px solid var(--border); }
.refresh-options { margin-inline-start: 22px; }
.refresh-options:disabled { opacity: .55; pointer-events: none; }

.reading-preview {
  display: flex;
  flex-direction: column;
  height: 11.5rem;
  margin-bottom: 20px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 11px;
}
.reading-preview:has(:focus-visible) { border-color: var(--accent); }
.reading-preview :deep(.cm-scroller) { overscroll-behavior-y: auto; }

@media (min-width: 40rem) {
  .reading-preview { height: 9rem; }
}

.highlight { isolation: isolate; }
.highlight::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset-inline: -10px;
  height: 44px;
  border-radius: 8px;
  animation: highlight-setting .8s ease-in-out .4s backwards;
}

@keyframes highlight-setting {
  from { background-color: var(--selected); }
}

@media (hover: hover) {
  nav button:enabled:hover:not([aria-current]), .settings-body :deep(.setting:hover) { color: var(--accent); }
}
</style>
