<script setup lang="ts">
import { useId } from 'vue'

import SettingName from './SettingName.vue'
import type { Checkbox } from './settings'

defineProps<{ item: Checkbox; label?: string }>()
const id = useId()
</script>

<template>
  <div class="setting">
    <SettingName :item="item" :input="id" :label="label" />
    <input :id="id" v-model="item.source.value" type="checkbox">
  </div>
</template>

<style scoped>
/* Keep the row clickable without nesting the reset button inside its label. */
.setting { position: relative; }
.setting :deep(.setting-name) { position: static; }
.setting :deep(label) { cursor: pointer; }
.setting :deep(label::after) { content: ''; position: absolute; inset: 0; }
input { position: relative; cursor: pointer; }
</style>
