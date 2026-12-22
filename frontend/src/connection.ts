import { computed, ref, watch } from 'vue'

import { checkStatus, lastStatus, session } from './auth/session'
import { monitorUpdates, recheckTargets, retryUpdates, updateState, updatesUnavailable } from './updates'

const canAccess = computed(() => session.state === 'authenticated' || session.state === 'disabled')

export const connectionError = computed(() => {
  if (!canAccess.value) return
  return lastStatus.value?.error ?? (updatesUnavailable.value ? 'updates' : undefined)
})

export function reportConnectionFailure() {
  if (!lastStatus.value?.error) checkStatus()
}

export function retryConnection() {
  checkStatus()
  retryUpdates()
}

export function monitorConnection() {
  const visible = ref(!document.hidden)
  const active = computed(() => visible.value && canAccess.value)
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
    visible.value = false
  }
  function resume() {
    visible.value = !document.hidden
    if (visible.value) checkStatus()
  }
  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) resume()
  }
  function online() {
    if (visible.value) retryConnection()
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
