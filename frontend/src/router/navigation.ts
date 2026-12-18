import { computed, inject, onScopeDispose, provide, ref, type InjectionKey } from 'vue'
import { useRouter } from 'vue-router'

import type { ViewPosition } from '../reader/editor'
import { linkedFile, type FileLink } from './links'

type Destination =
  | { kind: 'directory'; path: string }
  | { kind: 'file'; path: string; pane: number; position: ViewPosition }

export type Visit = Destination & { step: number }
export type Arrival = { root: string; file?: FileLink; visit?: Visit }

const beforeRestore: InjectionKey<Set<() => void>> = Symbol()

export function onHistoryRestore(callback: () => void) {
  const callbacks = inject(beforeRestore, null)
  if (!callbacks) return
  callbacks.add(callback)
  onScopeDispose(() => callbacks.delete(callback))
}

export function useAddress(open: (address: Arrival | undefined, delta: number) => void) {
  const router = useRouter()
  const history = router.options.history
  const callbacks = new Set<() => void>()
  provide(beforeRestore, callbacks)
  let incomingLink = false

  function read(url: string, delta: number) {
    const query = router.resolve(url).query
    const file = linkedFile(query)
    const home = query.folder === undefined && !file
    const root = typeof query.folder === 'string' ? query.folder : ''
    const visit = file ? undefined : history.state.visit as Visit | undefined
    incomingLink = !home && !visit
    open(home ? undefined : { root, file, visit }, delta)
  }

  // The URL can stay identical across many visits. Listen to traversal, not URL changes.
  onScopeDispose(history.listen((to, _from, info) => {
    // Closing the directory switcher can cancel a read. Do it before starting the new one.
    for (const callback of callbacks) callback()
    read(to, info.delta)
  }))
  read(history.location, 0)

  // The first successful destination consumes the incoming link, even after a failed read.
  return function write(root?: string, visit?: Visit) {
    void router.push({
      path: '/', query: { folder: root }, state: { visit: visit ?? null }, force: true, replace: incomingLink,
    })
    incomingLink = false
  }
}

type Bookmark = {
  origin?: number | 'recent'
  position?: ViewPosition
  list?: { path: string; cursor: string; offset: number }
}

export function useNavigation(initial: Visit | undefined, write: (visit: Visit) => void) {
  const router = useRouter()
  const bookmarks = new Map<number, Bookmark>()
  let displayed: Visit | undefined
  const step = ref(initial?.step ?? -1)
  const first = ref(initial?.step ?? 0)
  const last = ref(step.value)
  const canBack = computed(() => step.value > first.value)
  const canForward = computed(() => step.value < last.value)

  function traverse(visit: Visit, delta: number) {
    // The same root can have been opened again after visiting a different root.
    if (visit.step - step.value !== delta) return false
    displayed = undefined
    step.value = visit.step
    first.value = Math.min(first.value, visit.step)
    last.value = Math.max(last.value, visit.step)
    return true
  }

  function record(target: Destination, recent = false) {
    const origin = displayed?.kind === 'directory' ? displayed.step : displayed && bookmarks.get(displayed.step)?.origin
    const next = step.value + 1
    for (let i = next; i <= last.value; i++) bookmarks.delete(i)
    step.value = last.value = next
    displayed = { ...target, step: next }
    bookmarks.set(next, target.kind === 'file' ? { origin: recent ? 'recent' : origin } : {})
    write(displayed)
  }

  function restored(visit: Visit) {
    displayed = visit
    if (!bookmarks.has(visit.step)) bookmarks.set(visit.step, {})
  }

  function returnTo(origin: number) {
    router.go(origin - step.value)
  }

  return {
    get displayed() { return displayed },
    get current() { return displayed && bookmarks.get(displayed.step) },
    get destination() { return bookmarks.get(step.value) },
    canBack, canForward, record, traverse, restored, returnTo,
  }
}
