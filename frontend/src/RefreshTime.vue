<script setup lang="ts">
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRecentTime } from './recentTime'

const props = defineProps<{ updated: number; inMenu?: boolean }>()
const { t } = useI18n()
const { relativeTime, times } = useRecentTime(() => true, () => props.updated)
const time = computed(() => relativeTime(props.updated))
const label = computed(() => t('git.refreshed', { time: time.value }))
const open = ref(false)
</script>

<template>
  <TooltipProvider :delay-duration="300" disable-hoverable-content disable-closing-trigger>
    <TooltipRoot v-model:open="open">
      <TooltipTrigger class="refresh-time" :class="{ 'in-menu': inMenu }" :aria-label="label" @click="open = true">
        <time :datetime="new Date(updated).toISOString()">{{ inMenu ? time : label }}</time>
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent class="tooltip" :side="inMenu ? 'top' : 'right'" :side-offset="8" fallback-axis-side-direction="start"
                        :collision-padding="6" @escape-key-down.prevent="open = false">
          {{ times.full.format(updated) }}
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
</template>

<style scoped>
.refresh-time {
  min-height: 24px;
  color: var(--muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: left;
}

.refresh-time.in-menu {
  padding-inline: 10px;
  border-radius: 8px;
  text-align: right;
}

@media (hover: hover) {
  .refresh-time:hover { color: var(--accent); }
  .refresh-time.in-menu:hover { background: var(--soft); }
}
</style>
