import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { gzipSync } from 'node:zlib'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    vueDevTools(),
    tailwindcss(),
    {
      name: 'porthole-first-paint',
      apply: 'build',
      transformIndexHtml(html) {
        // Vite replaces the entry script and drops its blocking attribute.
        return html.replace('<script type="module"', '<script type="module" blocking="render"')
      },
    },
    {
      name: 'porthole-precompress',
      apply: 'build',
      writeBundle({ dir }, bundle) {
        if (!dir) return
        for (const name of Object.keys(bundle)) {
          if (!/^assets\/.+-[\w-]+\.(js|css)$/.test(name)) continue
          const path = join(dir, name)
          writeFileSync(path + '.gz', gzipSync(readFileSync(path)))
        }
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    cors: false,
    proxy: {
      '/api/': {
        target: 'http://127.0.0.1:8080',
        ws: true,
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
