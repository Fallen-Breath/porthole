import { computed, onScopeDispose, ref, watch } from 'vue'

import type { ContentSearchEnd, ContentSearchError } from '../api/contentSearch'
import type { FileSearchError, FileSearchResult } from '../api/search'
import { onLoginDismissed, session } from '../auth/session'
import { reportConnectionFailure } from '../connection'

type Outcome = FileSearchResult['end'] | FileSearchError | ContentSearchEnd['end'] | ContentSearchError
type SearchStatus = Outcome | 'idle' | 'scheduled' | 'running' | 'stopped'

export function useSearchRequest(run: (signal: AbortSignal) => Promise<Outcome>) {
  const status = ref<SearchStatus>('idle')
  const busy = computed(() => status.value === 'running' || status.value === 'unauthenticated')
  const showStop = ref(false)
  let controller: AbortController | undefined
  let timer: number | undefined

  // Short queries keep the magnifier. Switching modes must not restart the delay.
  watch(busy, (running, _, onCleanup) => {
    showStop.value = false
    if (!running) return
    const delay = window.setTimeout(() => { showStop.value = true }, 100)
    onCleanup(() => window.clearTimeout(delay))
  })

  function reset() {
    window.clearTimeout(timer)
    controller?.abort()
    controller = undefined
    status.value = 'idle'
  }

  function stop() {
    reset()
    status.value = 'stopped'
  }

  async function start() {
    reset()
    controller = new AbortController()
    const { signal } = controller
    status.value = 'running'
    try {
      const result = session.state === 'expired' ? 'unauthenticated' : await run(signal)
      if (signal.aborted) return
      controller = undefined
      status.value = result
      if (result === 'unauthenticated') session.requestLogin()
      if (result === 'connection' || result === 'unavailable') reportConnectionFailure()
    } catch (error) {
      if (!signal.aborted) throw error
    }
  }

  function schedule(delay: number) {
    reset()
    status.value = 'scheduled'
    timer = window.setTimeout(start, delay)
  }

  // A late 401 from the old session must not reopen a dismissed prompt
  // or expire the new session. Only the rejected search waits for sign-in.
  watch(() => session.state, state => {
    if (state === 'expired' && status.value === 'running') stop()
    if (status.value === 'unauthenticated' && (state === 'authenticated' || state === 'disabled')) void start()
  })
  onLoginDismissed(() => {
    if (status.value === 'unauthenticated' || status.value === 'scheduled') stop()
  })
  onScopeDispose(reset)
  return { status, busy, showStop, reset, stop, start, schedule }
}
