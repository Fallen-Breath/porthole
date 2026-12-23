<script setup lang="ts">
import { Check, FileDiff, LoaderCircle, Pin, TriangleAlert } from '@lucide/vue'

import { fileIcon } from '../files/display'
import type { ReadingTab } from './tabs'

defineProps<{ tab: ReadingTab; size: number }>()
</script>

<template>
  <LoaderCircle v-if="tab.refreshing" class="animate-spin" :size="size" />
  <TriangleAlert v-else-if="tab.source.content && tab.source.refreshError" class="text-(--warning)" :size="size" />
  <Check v-else-if="tab.refreshConfirmation" class="text-(--accent)" :size="size" />
  <component v-else :is="tab.pinned ? Pin : tab.source.scope ? FileDiff : fileIcon(tab.source.path)"
             :class="{ pin: tab.pinned }" :size="size" />
</template>
