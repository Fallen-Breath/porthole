import { shallowRef } from 'vue'

// Preload once for both panes and the settings preview. Null means a reload is needed.
export const views = shallowRef<typeof import('./views') | null>()
export const loadViews = import('./views').then(
  module => (views.value = module),
  () => { views.value = null },
)
