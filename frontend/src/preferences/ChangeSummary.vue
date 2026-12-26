<script setup lang="ts">
import { ArrowRight } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import type { ChangeSection } from './settings'

defineProps<{ sections: ChangeSection[]; grouped: boolean; showRules?: boolean }>()
const { t } = useI18n()
</script>

<template>
  <div class="summary">
    <section v-for="{ group, items } in sections" :key="group">
      <h4 v-if="grouped">{{ t('preferences.' + group) }}</h4>
      <div v-for="item in items" :key="item.title" class="entry">
        <code v-if="showRules && group === 'associations'">{{ item.title }}</code>
        <span v-else>{{ item.title }}</span>
        <span class="targets">
          <span>{{ item.before }}</span>
          <ArrowRight :size="14" />
          <strong>{{ item.after }}</strong>
        </span>
      </div>
    </section>
  </div>
</template>

<style scoped>
.summary {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding: 0 var(--inset) 12px;
}

section + section { border-top: 1px solid var(--border); margin-top: 10px; padding-top: 12px; }
h4 { color: var(--muted); font-size: 13px; font-weight: 550; margin-bottom: 4px; }
.entry { display: flex; flex-wrap: wrap; gap: 3px 12px; align-items: center; padding: 5px 0; font-size: 14px; }
code { font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.targets { display: flex; gap: 7px; align-items: center; color: var(--muted); margin-left: auto; min-width: 0; }
.targets svg { flex: none; color: var(--subtle); }
strong { color: var(--accent); font-weight: 600; }
</style>
