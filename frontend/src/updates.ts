import { computed, ref, shallowReactive, watch, type Ref } from 'vue'

import { connectUpdates, type UpdateTarget } from './api/updates.ts'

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
export const updatesUnavailable = ref(false)
export const contentUpdatesUnavailable = computed(() =>
  updatesUnavailable.value && [...entries.values()].some(entry => entry.target.kind !== 'trust'),
)
let reconnect: (() => void) | undefined

function targetKey(target: UpdateTarget) {
  return target.kind === 'trust' ? 'trust' : JSON.stringify([target.kind, target.root, target.path])
}

export function isWatching(target: UpdateTarget) {
  return entries.get(targetKey(target))?.confirmation?.type === 'ready'
}

export function retryUpdates() {
  reconnect?.()
}

export function recheckTargets() {
  for (const entry of entries.values()) {
    if (entry.confirmation?.type !== 'ready') continue
    for (const observer of entry.observers) observer.notify(entry.confirmation)
  }
}

// Keep the subscription live while a user request takes precedence.
export function waitForIdle(busy: () => boolean, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const stop = watch(busy, finish)
    function finish() {
      stop()
      signal.removeEventListener('abort', finish)
      resolve()
    }
    signal.addEventListener('abort', finish)
  })
}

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
      if (!reading) void run(event)
      else if (!pending || event.type === 'changed') pending = event
    },
    cancel() {
      pending = undefined
      reading?.abort()
      reading = undefined
    },
  }

  const key = targetKey(target)
  let entry = entries.get(key)
  if (!entry) {
    entry = shallowReactive<Entry>({ target, observers: new Set() })
    entries.set(key, entry)
  }
  entry.observers.add(observer)
  if (entry.confirmation) observer.notify(entry.confirmation)
  const unsubscribe = () => {
    observer.cancel()
    if (entry.observers.delete(observer) && !entry.observers.size) entries.delete(key)
  }
  return Object.assign(unsubscribe, { changed: () => observer.notify({ type: 'changed' }) })
}

export function monitorUpdates(enabled: Readonly<Ref<boolean>>) {
  let connection: ReturnType<typeof connectUpdates> | undefined
  let active: Entry[] = []
  let sent: Entry[] | undefined
  let retry: number | undefined
  let warning: number | undefined
  let delay = 1000

  function clearOutage() {
    window.clearTimeout(warning)
    warning = undefined
    updatesUnavailable.value = false
    delay = 1000
  }

  function reset() {
    window.clearTimeout(retry)
    reconnect = undefined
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
    window.clearTimeout(retry)
    reconnect = undefined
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
      clearOutage()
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
      // Keep one warning across attempts, even when only the upgrade is failing.
      warning ??= window.setTimeout(() => { updatesUnavailable.value = true }, 3000)
      reconnect = connect
      retry = window.setTimeout(connect, delay)
      delay = Math.min(30_000, delay * 2)
    })
  }

  function stop() {
    reset()
    clearOutage()
    updateState.value = 'idle'
  }

  const stopSync = watch(() => [...entries.values()], sync)
  const stopWatching = watch([enabled, () => entries.size > 0], ([allowed, needed]) => {
    stop()
    if (allowed && needed) connect()
  }, { immediate: true })

  return () => {
    stopSync()
    stopWatching()
    stop()
  }
}
