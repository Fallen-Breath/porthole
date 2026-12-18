<script setup lang="ts">
import { ArrowLeftRight, Columns2, Maximize2, Minimize2, Rows2 } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  both: boolean
  solo: boolean
  direction: 'horizontal' | 'vertical'
  canFit: boolean
  canRotate: boolean
}>()
const emit = defineEmits<{ split: []; rotate: [event: MouseEvent]; maximize: []; restore: []; switch: [event: MouseEvent] }>()
const { t } = useI18n()
const horizontal = computed(() => props.direction === 'horizontal')
const rotateLabel = computed(() => t(horizontal.value ? 'workspace.stacked' : 'workspace.sideBySide'))
const action = computed(() => {
  if (!props.both) return { label: 'workspace.split', icon: horizontal.value ? Columns2 : Rows2, run: () => emit('split') }
  if (!props.canFit) return { label: 'workspace.switchPane', icon: ArrowLeftRight, run: (event: MouseEvent) => emit('switch', event) }
  if (props.solo) return { label: 'workspace.restorePanes', icon: Minimize2, run: () => emit('restore') }
  return { label: 'workspace.focusPane', icon: Maximize2, run: () => emit('maximize') }
})
</script>

<template>
  <button v-if="both && !solo && canRotate" class="toolbar-button rotate-panes" :title="rotateLabel"
          :aria-label="rotateLabel" @click="emit('rotate', $event)">
    <component :is="horizontal ? Rows2 : Columns2" :size="18" />
  </button>
  <button v-if="both || canFit" class="toolbar-button pane-action" :title="t(action.label)" :aria-label="t(action.label)"
          @click="action.run">
    <component :is="action.icon" :size="18" />
  </button>
</template>
