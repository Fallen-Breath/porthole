<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <figure>
    <figcaption>{{ t('preferences.preview') }}</figcaption>
    <ul><slot /></ul>
  </figure>
</template>

<style scoped>
figure { margin-top: 18px; }
figcaption { color: var(--muted); font-size: 13px; margin-bottom: 8px; }
ul { padding-block: 4px; border: 1px solid var(--border); border-radius: 11px; }
:slotted(li) {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 36px;
  padding-inline: 14px;
  font-size: 14px;
}
ul :deep(svg) { flex: none; color: var(--muted); }
</style>
