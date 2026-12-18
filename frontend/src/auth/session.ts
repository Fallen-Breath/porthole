import { reactive, shallowRef, watch } from 'vue'

import { parseAuthState, readStatus, submitAuth, type AuthStatus } from '../api/auth'
import { clearWorkspace } from '../workspaceStorage'

type State = AuthStatus['state'] | 'checking' | 'unavailable' | 'expired'
export type SessionNotice = 'connection' | 'unavailable' | 'cookies' | 'incorrect' | 'signOutFailed' | 'signOutUnknown'
type Action = 'initial' | 'status' | 'sync' | 'login' | 'logout'

const channel = new BroadcastChannel('porthole.session')
const current = shallowRef<AbortController>()
let nextCheck: number | undefined

// Passwords must not appear in the Pinia action timeline.
export const session = reactive({
  state: 'checking' as State,
  prompt: false,
  notice: undefined as SessionNotice | undefined,
  pending: undefined as 'login' | 'logout' | undefined,
  get busy() {
    return !!current.value
  },
  clearNotice() {
    session.notice = undefined
  },
  closePrompt() {
    session.prompt = false
    session.notice = undefined
  },
  requestLogin() {
    if (session.state !== 'expired') session.expire()
    if (session.state === 'expired') session.prompt = true
  },
  expire() {
    if (session.pending) return
    stopChecking()
    session.notice = undefined
    session.state = 'expired'
    channel.postMessage('expired')
  },
  check: () => update('status'),
  login: (password: string) => update('login', password),
  logout: () => update('logout'),
})

export function onLoginDismissed(cancel: () => void) {
  watch(() => session.prompt, shown => {
    if (!shown && session.state === 'expired') cancel()
  })
}

function resume() {
  if (!document.hidden) void session.check()
}

function onPageShow(event: PageTransitionEvent) {
  if (event.persisted) resume()
}

function stopChecking() {
  window.clearTimeout(nextCheck)
  current.value?.abort()
  current.value = undefined
}

function clearSession() {
  clearWorkspace()
  stopChecking()
  session.prompt = false
  session.pending = undefined
  session.notice = undefined
  session.state = 'unauthenticated'
}

function completeLogout() {
  clearSession()
  channel.postMessage('logout')
}

async function update(action: Action, password?: string) {
  if (session.pending || (session.busy && action === 'status')) return
  stopChecking()
  current.value = new AbortController()
  const { signal } = current.value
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
        if (previous !== 'expired') session.state = 'checking'
      } else {
        writeFailure = result
      }
    }

    // Only the first render can use the document's snapshot. Always check the
    // current cookie after a login or an uncertain write.
    const initial = action === 'initial' ? parseAuthState(document.documentElement.dataset.portholeAuth) : undefined
    const state = initial ?? await readStatus(signal)
    if (signal.aborted) return
    // A lost logout response needs a status check, never an automatic second write.
    const checkingLogout = action === 'logout' || session.notice === 'signOutUnknown'
    if (state === 'connection' || state === 'unavailable') {
      session.notice = checkingLogout ? 'signOutUnknown' : state
      if (session.state === 'checking') session.state = 'unavailable'
      return
    }
    if (checkingLogout && state === 'unauthenticated') return completeLogout()
    const expired = state === 'unauthenticated' &&
      (previous === 'authenticated' || previous === 'disabled' || previous === 'expired')
    session.state = expired ? 'expired' : state
    if (!expired) session.prompt = false
    if (state === 'unauthenticated') {
      if (action === 'login') session.notice = writeFailure ?? 'cookies'
      else if (session.notice !== 'incorrect' && session.notice !== 'cookies') session.notice = undefined
    } else if (checkingLogout && state === 'authenticated') {
      session.notice = 'signOutFailed'
    } else {
      session.notice = undefined
    }

    // Status observations are hints. Don't echo a check initiated by another tab.
    if (action !== 'sync' && previous !== 'checking' && state !== previous) {
      if (state === 'authenticated') channel.postMessage('login')
      if (previous === 'authenticated' && state === 'unauthenticated') channel.postMessage('expired')
    }
  } finally {
    if (!signal.aborted) {
      session.pending = undefined
      current.value = undefined
      // TODO: With auto-refresh, coordinate HTTP failures and WebSocket reconnects to report
      // each outage once, back off retries and recheck subscribed content per refresh settings.
      if (session.state === 'authenticated') nextCheck = window.setTimeout(resume, 30_000)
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
  window.addEventListener('pageshow', onPageShow)
  void update('initial')
  return () => {
    stopChecking()
    channel.close()
    window.removeEventListener('online', resume)
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('pageshow', onPageShow)
  }
}
