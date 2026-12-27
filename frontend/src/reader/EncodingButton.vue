<script setup lang="ts">
import EncodingPanel from './EncodingPanel.vue'
import ReaderTool from './ReaderTool.vue'
import type { EncodingControl } from './reader'

defineProps<{ control: EncodingControl; wide: boolean }>()
</script>

<template>
  <ReaderTool :wide align="end" :aria-describedby="undefined">
    <template #trigger><slot /></template>
    <template #default="{ popover, close }">
      <EncodingPanel :control :popover @close="close" />
    </template>
  </ReaderTool>
</template>
