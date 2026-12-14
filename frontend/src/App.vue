<script setup lang="ts">
import { ref } from 'vue'

const endpoint = '/api/example'
const loading = ref(false)
const message = ref('')
const error = ref('')

async function requestExample() {
  loading.value = true
  error.value = ''
  try {
    const response = await fetch(endpoint)
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`)
    }
    const data: { message: string } = await response.json()
    message.value = data.message || 'The server returned no message.'
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <main class="grid min-h-dvh place-items-center bg-slate-50 px-4 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
    <section class="w-full max-w-md">
      <h1 class="mb-6 flex items-center gap-2 text-3xl font-semibold tracking-tight">
        <img src="/logo.svg" width="40" height="40" alt="">
        Porthole
      </h1>
      <div class="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div class="flex flex-wrap items-center justify-between gap-3 p-5">
          <code class="text-sm">
            <span class="font-semibold text-teal-700 dark:text-teal-400">GET</span> {{ endpoint }}
          </code>
          <button
            type="button"
            class="cursor-pointer rounded-lg bg-blue-700 px-4 py-3 text-sm font-medium text-white
                   hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60
                   focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            :disabled="loading"
            @click="requestExample"
          >
            Send
          </button>
        </div>
        <p role="status" class="border-t border-slate-200 p-5 text-sm wrap-anywhere dark:border-slate-800">
          <span v-if="loading">Waiting for a response…</span>
          <span v-else-if="error" class="text-red-700 dark:text-red-400">Request failed ({{ error }})</span>
          <span v-else-if="message">{{ message }}</span>
          <span v-else class="text-slate-500 dark:text-slate-400">No request sent yet.</span>
        </p>
      </div>
    </section>
  </main>
</template>
