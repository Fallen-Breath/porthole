<script setup lang="ts">
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRecentTime } from './recentTime'

const props = defineProps<{ updated: number }>()
const { t } = useI18n()
const { relativeTime, times } = useRecentTime(() => true, () => props.updated)
const open = ref(false)
</script>

<template>
  <TooltipProvider :delay-duration="300" disable-hoverable-content disable-closing-trigger>
    <TooltipRoot v-model:open="open">
      <TooltipTrigger class="refresh-time" @click="open = true">
        <time :datetime="new Date(updated).toISOString()">{{ t('git.refreshed', { time: relativeTime(updated) }) }}</time>
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent class="tooltip" side="right" :side-offset="8" fallback-axis-side-direction="start"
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

@media (hover: hover) {
  .refresh-time:hover { color: var(--accent); }
}
</style>
