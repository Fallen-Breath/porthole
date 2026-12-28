<script setup lang="ts">
import { ArrowLeftToLine, ArrowRight, ArrowRightToLine } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ percentage: number }>()
const emit = defineEmits<{ jump: [percent: number] }>()
const { t } = useI18n()

// The displayed position is rounded. Returning to that number can still be a jump.
const target = ref<number>()
const percent = computed(() => target.value ?? props.percentage)

function confirm() {
  if (target.value !== undefined) emit('jump', target.value)
}
</script>

<template>
  <div class="slider">
    <div class="scale">
      <button type="button" @click="emit('jump', 0)">
        <ArrowLeftToLine :size="16" />{{ t('reader.segment.beginning') }}
      </button>
      <output v-if="target === undefined">{{ percent }}%</output>
      <button v-else type="button" class="confirm" @click="confirm">
        {{ t('reader.segment.goPercent', { percent }) }}<ArrowRight :size="15" />
      </button>
      <button type="button" @click="emit('jump', 100)">
        {{ t('reader.segment.end') }}<ArrowRightToLine :size="16" />
      </button>
    </div>
    <input type="range" min="0" max="100" step="1" :value="percent" :style="{ '--percent': percent + '%' }"
           :aria-label="t('reader.segment.percent')" :aria-valuetext="percent + '%'"
           @input="target = ($event.target as HTMLInputElement).valueAsNumber" @keydown.enter.prevent="confirm">
  </div>
</template>

<style scoped>
.slider {
  grid-column: 1 / -1;
  border-bottom: 1px solid var(--border);
  padding-block: 8px 10px;
  font-variant-numeric: tabular-nums;
}

.scale {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-inline: -8px;
  color: var(--muted);
}

button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: var(--control-size);
  padding-inline: 8px;
  border-radius: 7px;
  color: var(--accent);
  font-weight: 500;
  white-space: nowrap;
}
.confirm { font-weight: 550; }
@media (hover: hover) {
  button:hover { background: var(--soft); }
}

input {
  --track: linear-gradient(to right, var(--accent) var(--percent), var(--border) var(--percent));
  --ring: 0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent);
  appearance: none;
  display: block;
  width: 100%;
  height: var(--control-size);
  margin-top: -3px;
  background: none;
  accent-color: var(--accent);
  cursor: pointer;
  touch-action: pan-y;
}
input:focus-visible { outline: 2px solid var(--accent); border-radius: 8px; }
input::-webkit-slider-runnable-track { height: 4px; border-radius: 6px; background: var(--track); }
input::-moz-range-track { height: 4px; border-radius: 6px; background: var(--track); }
input::-webkit-slider-thumb {
  appearance: none;
  margin-top: -6.5px;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--accent);
  border: 2px solid var(--surface);
  box-shadow: var(--ring);
}
input::-moz-range-thumb {
  box-sizing: border-box;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--accent);
  border: 2px solid var(--surface);
  box-shadow: var(--ring);
}
</style>
