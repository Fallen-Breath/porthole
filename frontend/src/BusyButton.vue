<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'

defineProps<{ busy: boolean }>()
const emit = defineEmits<{ click: [event: MouseEvent] }>()
</script>

<template>
  <button class="relative" :aria-disabled="busy || undefined" :aria-busy="busy"
          @click="busy ? $event.preventDefault() : emit('click', $event)">
    <span :class="{ 'opacity-0': busy }"><slot /></span>
    <LoaderCircle v-if="busy" class="absolute animate-spin" :size="18" aria-hidden="true" />
  </button>
</template>
