<script setup lang="ts">
import {
  DialogOverlay, DialogPortal, DialogRoot, DialogTrigger, PopoverPortal, PopoverRoot, PopoverTrigger,
} from 'reka-ui'
import { ref } from 'vue'

import { isTouch } from '../files/display'
import { DialogContent, PopoverContent } from '../overlays'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ wide: boolean; align: 'start' | 'end' }>()
const open = ref(false)
const popover = ref(false)

// Choose once per opening so resizing doesn't remount a form mid-edit.
function chooseLayout(event: MouseEvent) {
  popover.value = props.wide && !isTouch(event)
}
</script>

<template>
  <component :is="popover ? PopoverRoot : DialogRoot" v-slot="{ close }" v-model:open="open">
    <component :is="popover ? PopoverTrigger : DialogTrigger" as-child @click="chooseLayout">
      <slot name="trigger" />
    </component>
    <PopoverPortal v-if="popover">
      <PopoverContent as-child class="workspace-popover reader-panel density-aware" side="top" :align="align"
                      :side-offset="6" :collision-padding="8" v-bind="$attrs">
        <slot :popover="true" :close="close" />
      </PopoverContent>
    </PopoverPortal>
    <DialogPortal v-else>
      <DialogOverlay class="dialog-overlay" />
      <DialogContent as-child class="dialog reader-panel" v-bind="$attrs">
        <slot :popover="false" :close="close" />
      </DialogContent>
    </DialogPortal>
  </component>
</template>

<style>
.reader-panel.workspace-popover {
  max-height: var(--reka-popover-content-available-height);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.reader-panel.dialog {
  height: fit-content;
  overflow-y: auto;
}
</style>
