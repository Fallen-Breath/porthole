import { reactive, shallowRef, watch } from 'vue'

import { parseAuthState, readStatus, submitAuth, type AuthStatus, type StatusResult } from '../api/auth'
import { clearWorkspace } from '../workspaceStorage'

type State = AuthStatus['state'] | 'checking' | 'unavailable' | 'expired'
type SessionNotice = 'connection' | 'unavailable' | 'cookies' | 'incorrect' | 'verifyLogin' | 'signOutFailed' | 'signOutUnknown'
type Action = 'initial' | 'status' | 'sync' | 'login' | 'logout'

const channel = new BroadcastChannel('porthole.session')
const current = shallowRef<AbortController>()
export const lastStatus = shallowRef<StatusResult>()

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
    if (session.notice !== 'verifyLogin') session.notice = undefined
  },
  requestLogin() {
    if (session.state !== 'expired') session.expire()
    if (session.state === 'expired') session.prompt = true
  },
  expire() {
    if (session.pending) return
    if (session.notice === 'signOutUnknown') return completeLogout()
    stopChecking()
    session.notice = undefined
    session.state = 'expired'
    channel.postMessage('expired')
  },
  login: (password: string) => update('login', password),
  logout: () => update('logout'),
})

export function onLoginDismissed(cancel: () => void) {
  watch(() => session.prompt, shown => {
    if (!shown && session.state === 'expired') cancel()
  })
}

export function checkStatus() {
  void update('status')
}

function stopChecking() {
  current.value?.abort()
  current.value = undefined
}

function clearSession() {
  clearWorkspace()
  stopChecking()
  lastStatus.value = undefined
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
    const result: StatusResult = initial ? { state: initial } : await readStatus(signal)
    if (signal.aborted) return
    lastStatus.value = result

    // A lost logout response needs a status check, never an automatic second write.
    const checkingLogout = action === 'logout' || session.notice === 'signOutUnknown'
    if (result.error) {
      if (checkingLogout) session.notice = 'signOutUnknown'
      else if (session.state === 'checking') session.state = 'unavailable'
      else if (action === 'login' && !writeFailure) session.notice = 'verifyLogin'
      else if (action === 'login' || session.state === 'unauthenticated') session.notice = result.error
      return
    }
    const { state } = result
    if (checkingLogout && state === 'unauthenticated') return completeLogout()
    const expired = state === 'unauthenticated' &&
      (previous === 'authenticated' || previous === 'disabled' || previous === 'expired')
    session.state = expired ? 'expired' : state
    if (!expired) session.prompt = false
    if (state === 'unauthenticated') {
      if (action === 'login') session.notice = writeFailure ?? 'cookies'
      else if (session.notice !== 'incorrect' && session.notice !== 'cookies') session.notice = undefined
    } else if (state === 'authenticated' && (checkingLogout || session.notice === 'signOutFailed')) {
      // A successful background check doesn't resolve a failed sign-out.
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
  void update('initial')
  return () => {
    stopChecking()
    channel.close()
  }
}
