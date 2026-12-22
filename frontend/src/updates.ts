import { ref, shallowReactive, watch } from 'vue'

import { connectUpdates, type UpdateTarget } from './api/updates'
import { session } from './auth/session'

type Confirmation = { type: 'ready' } | { type: 'error'; error: string }
type Update = Confirmation | { type: 'changed' }

interface Observer {
  notify: (event: Update) => void
  cancel: () => void
}

interface Entry {
  target: UpdateTarget
  observers: Set<Observer>
  confirmation?: Confirmation
}

const entries = shallowReactive(new Map<string, Entry>())
export const updateState = ref<'idle' | 'connecting' | 'ready' | 'disconnected'>('idle')

// Two views may share a subscription, but each decides what to read and
// whether it can still accept the result. Keep at most one follow-up per view.
export function watchTarget(target: UpdateTarget, check: (event: Update, signal: AbortSignal) => Promise<void>) {
  let reading: AbortController | undefined
  let pending: Update | undefined

  async function run(event: Update) {
    const controller = new AbortController()
    reading = controller
    try {
      await check(event, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) throw error
    } finally {
      if (reading === controller) {
        reading = undefined
        if (pending) {
          const next = pending
          pending = undefined
          void run(next)
        }
      }
    }
  }

  const observer: Observer = {
    notify(event) {
      if (reading) pending = event
      else void run(event)
    },
    cancel() {
      pending = undefined
      reading?.abort()
      reading = undefined
    },
  }

  const key = JSON.stringify([target.kind, target.root, target.path])
  let entry = entries.get(key)
  if (!entry) {
    entry = { target, observers: new Set() }
    entries.set(key, entry)
  }
  entry.observers.add(observer)
  if (entry.confirmation) observer.notify(entry.confirmation)
  return () => {
    observer.cancel()
    if (entry.observers.delete(observer) && !entry.observers.size) entries.delete(key)
  }
}

export function monitorUpdates() {
  const visible = ref(!document.hidden)
  let connection: ReturnType<typeof connectUpdates> | undefined
  let active: Entry[] = []
  let sent: Entry[] | undefined
  let retry: number | undefined
  let delay = 1000

  function reset() {
    connection?.close()
    connection = undefined
    sent = undefined
    active = []
    for (const entry of entries.values()) {
      entry.confirmation = undefined
      for (const observer of entry.observers) observer.cancel()
    }
  }

  // The server processes complete lists in order. Until it confirms the
  // next list, indices in change notices still belong to the previous one.
  function sync() {
    if (!connection?.open || sent || !entries.size) return
    const current = [...entries.values()]
    if (current.length === active.length && current.every((entry, i) => entry === active[i])) return
    sent = current
    connection.subscribe(current.map(entry => entry.target))
  }

  function connect() {
    updateState.value = 'connecting'
    connection = connectUpdates(sync, message => {
      if (message.type === 'changed') {
        for (const index of message.indices) {
          for (const observer of active[index]!.observers) observer.notify({ type: 'changed' })
        }
        return
      }
      if (!sent) return
      active = sent
      sent = undefined
      delay = 1000
      updateState.value = 'ready'
      const errors = new Map(message.errors?.map(({ index, error }) => [index, error]))
      active.forEach((entry, index) => {
        if (entry.confirmation) return
        const error = errors.get(index)
        entry.confirmation = error ? { type: 'error', error } : { type: 'ready' }
        for (const observer of entry.observers) observer.notify(entry.confirmation)
      })
      sync()
    }, () => {
      reset()
      updateState.value = 'disconnected'
      // A failed handshake does not tell the browser whether login expired.
      void session.check()
      retry = window.setTimeout(connect, delay)
      delay = Math.min(30_000, delay * 2)
    })
  }

  function stop() {
    window.clearTimeout(retry)
    reset()
    delay = 1000
    updateState.value = 'idle'
  }

  const stopSync = watch(() => [...entries.values()], sync)
  const stopWatching = watch([visible, () => entries.size > 0, () => session.state], ([shown, needed, state]) => {
    stop()
    if (shown && needed && (state === 'authenticated' || state === 'disabled')) connect()
  }, { immediate: true })

  function hide() {
    visible.value = false
  }
  function resume() {
    visible.value = !document.hidden
  }
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', resume)
  document.addEventListener('visibilitychange', resume)
  return () => {
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', resume)
    document.removeEventListener('visibilitychange', resume)
    stopSync()
    stopWatching()
    stop()
  }
}
