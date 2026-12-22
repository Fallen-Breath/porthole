import { computed, ref, watch } from 'vue'

import { checkStatus, lastStatus, session } from './auth/session'
import { contentUpdatesUnavailable, monitorUpdates, recheckTargets, retryUpdates, updateState } from './updates'

const canAccess = computed(() => session.state === 'authenticated' || session.state === 'disabled')
export const foreground = ref(!document.hidden)

export const connectionError = computed(() => {
  if (!canAccess.value) return
  return lastStatus.value?.error ?? (contentUpdatesUnavailable.value ? 'updates' : undefined)
})

export function reportConnectionFailure() {
  if (!lastStatus.value?.error) checkStatus()
}

export function retryConnection() {
  checkStatus()
  retryUpdates()
}

export function monitorConnection() {
  const active = computed(() => foreground.value && canAccess.value)
  const stopUpdates = monitorUpdates(active)

  // One foreground check serves both session expiry and recovery from a failed status request.
  const stopPolling = watch([active, lastStatus], ([allowed, result], _, onCleanup) => {
    if (!allowed || (session.state !== 'authenticated' && !result?.error)) return
    const timer = window.setTimeout(checkStatus, 30_000)
    onCleanup(() => window.clearTimeout(timer))
  }, { immediate: true })

  const stopSocketCheck = watch(updateState, state => {
    // A failed upgrade doesn't tell the browser whether the session expired.
    if (state === 'disconnected') reportConnectionFailure()
    if (state === 'ready' && lastStatus.value?.error) checkStatus()
  })
  const stopRecovery = watch(lastStatus, (result, previous) => {
    if (active.value && previous?.error && result && !result.error) recheckTargets()
  })

  function hide() {
    foreground.value = false
  }
  function resume() {
    foreground.value = !document.hidden
    if (foreground.value) checkStatus()
  }
  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) resume()
  }
  function online() {
    if (foreground.value) retryConnection()
  }
  window.addEventListener('online', online)
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', onPageShow)
  document.addEventListener('visibilitychange', resume)
  return () => {
    window.removeEventListener('online', online)
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', onPageShow)
    document.removeEventListener('visibilitychange', resume)
    stopRecovery()
    stopSocketCheck()
    stopPolling()
    stopUpdates()
  }
}
