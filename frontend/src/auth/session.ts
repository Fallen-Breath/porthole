import { reactive } from 'vue'

import { readStatus, submitAuth, type AuthStatus } from '../api/auth'

type State = AuthStatus['state'] | 'checking' | 'unavailable'
type Notice = 'connection' | 'unavailable' | 'expired' | 'cookies' | 'incorrect'
type Action = 'status' | 'sync' | 'login' | 'logout'

const channel = new BroadcastChannel('porthole.session')
let current: AbortController | undefined
let nextCheck: number | undefined

// Passwords must not appear in the Pinia action timeline.
export const session = reactive({
  state: 'checking' as State,
  notice: undefined as Notice | undefined,
  pending: undefined as 'login' | 'logout' | undefined,
  clearNotice() {
    session.notice = undefined
  },
  check: () => update('status'),
  login: (password: string) => update('login', password),
  logout: () => update('logout'),
})

function resume() {
  if (!document.hidden) void session.check()
}

function stopChecking() {
  window.clearTimeout(nextCheck)
  current?.abort()
  current = undefined
}

function clearSession() {
  stopChecking()
  session.pending = undefined
  session.notice = undefined
  session.state = 'unauthenticated'
}

function completeLogout() {
  clearSession()
  channel.postMessage('logout')
}

async function update(action: Action, password?: string) {
  if (session.pending || (current && action === 'status')) return
  stopChecking()
  current = new AbortController()
  const { signal } = current
  const previous = session.state
  if (previous === 'unavailable') session.state = 'checking'

  try {
    let writeFailure: 'connection' | 'unavailable' | undefined
    if (action === 'login' || action === 'logout') {
      session.pending = action
      session.notice = undefined
      const result = await submitAuth(action, signal, password === undefined ? undefined : { password })
      if (signal.aborted) return
      if (result === 'incorrect') {
        session.notice = 'incorrect'
        return
      }
      if (result === 'ok') {
        if (action === 'logout') return completeLogout()
        session.state = 'checking'
      } else {
        writeFailure = result
      }
    }

    // Check the cookie after login or an uncertain write. Never replay a POST.
    const state = await readStatus(signal)
    if (signal.aborted) return
    if (state === 'connection' || state === 'unavailable') {
      session.notice = state
      if (session.state === 'checking') session.state = 'unavailable'
      return
    }
    session.state = state
    if (state === 'unauthenticated') {
      if (action === 'login') session.notice = writeFailure ?? 'cookies'
      else if (previous === 'authenticated' && action !== 'logout') session.notice = 'expired'
      else if (session.notice === 'connection' || session.notice === 'unavailable') session.notice = undefined
    } else if (action === 'logout' && writeFailure) {
      session.notice = writeFailure
    } else {
      session.notice = undefined
      if (state === 'authenticated') nextCheck = window.setTimeout(resume, 30_000)
    }

    // Status observations are hints. Don't echo a check initiated by another tab.
    if (action !== 'sync' && previous !== 'checking' && state !== previous) {
      if (state === 'authenticated') channel.postMessage('login')
      if (previous === 'authenticated' && state === 'unauthenticated') channel.postMessage('expired')
    }
  } finally {
    if (!signal.aborted) {
      session.pending = undefined
      current = undefined
    }
  }
}

export function monitorSession() {
  channel.onmessage = event => {
    if (event.data === 'logout') clearSession()
    // An old expiry must not interrupt a login or its recovery in another tab.
    if (event.data === 'login' || (event.data === 'expired' && session.state === 'authenticated')) {
      void update('sync')
    }
  }
  window.addEventListener('online', resume)
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('pageshow', resume)
  void session.check()
  return () => {
    stopChecking()
    channel.close()
    window.removeEventListener('online', resume)
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('pageshow', resume)
  }
}
