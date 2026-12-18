import { computed, ref, watch, watchPostEffect, type Ref } from 'vue'

export type Direction = 'horizontal' | 'vertical'

export function usePaneLayout(
  area: Ref<HTMLElement | null>,
  both: Ref<boolean>,
  wide: Ref<boolean>,
  saved?: { direction?: Direction; solo: boolean },
) {
  const width = ref(0)
  const height = ref(0)
  const preferred = ref(saved?.direction)
  const solo = ref(saved?.solo ?? false)

  watchPostEffect(onCleanup => {
    if (!area.value) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry!.contentRect.width) return
      width.value = entry!.contentRect.width
      height.value = entry!.contentRect.height
    })
    observer.observe(area.value)
    onCleanup(() => observer.disconnect())
  })

  // Leave room for each file name, its controls and several lines of code.
  const columns = computed(() => width.value >= 520)
  const rows = computed(() => height.value >= (wide.value ? 380 : 300))
  const canFit = computed(() => columns.value || rows.value)
  const canRotate = computed(() => columns.value && rows.value)
  const direction = computed<Direction>(() => {
    if (!columns.value) return 'vertical'
    if (!rows.value) return 'horizontal'
    return preferred.value ?? (width.value >= 720 || width.value > height.value ? 'horizontal' : 'vertical')
  })
  const split = computed(() => both.value && !solo.value && canFit.value)

  function rotate() {
    preferred.value = direction.value === 'horizontal' ? 'vertical' : 'horizontal'
  }

  watch(both, enabled => {
    if (!enabled) {
      solo.value = false
      preferred.value = undefined
    }
  })

  return { solo, preferred, direction, split, canFit, canRotate, rotate }
}
