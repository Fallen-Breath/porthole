import { createApp } from 'vue'
import { createPinia } from 'pinia'

import './style.css'
import App from './App.vue'
import router from './router'
import { i18n } from './preferences'

const app = createApp(App)

app.use(createPinia())
app.use(i18n)
app.use(router)

app.mount('#app')

// Defer loading common Reka UI overlays until page load to reduce first-open latency.
// https://github.com/unovue/reka-ui/pull/3114
// https://vite.dev/guide/features.html#glob-import
if (import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const components = import.meta.glob([
      '/node_modules/reka-ui/dist/PopoverContentNonModal.js',
      '/node_modules/reka-ui/dist/TooltipContentImpl.js',
    ], { exhaustive: true })
    void Promise.allSettled(Object.values(components).map(load => load()))
  })
}
