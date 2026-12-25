<script setup lang="ts">
import { List, ListTree } from '@lucide/vue'
import { useId } from 'vue'

import SettingName from './SettingName.vue'
import type { ListView } from './settings'

defineProps<{ item: ListView }>()
const name = useId()
</script>

<template>
  <div class="view" role="group">
    <h4><SettingName :item="item" /></h4>
    <div class="segmented-control" role="radiogroup" :aria-label="item.title">
      <label>
        <input v-model="item.source.value" type="radio" :name="name" value="tree">
        <ListTree :size="17" />{{ item.format('tree') }}
      </label>
      <label>
        <input v-model="item.source.value" type="radio" :name="name" value="list">
        <List :size="17" />{{ item.format('list') }}
      </label>
    </div>
  </div>
</template>

<style scoped>
.view {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

h4 { font-weight: 600; }
.segmented-control { font-size: 14px; }
label { min-width: 110px; }

@media (max-width: 30rem) {
  .view { flex-direction: column; align-items: stretch; }
}
</style>
