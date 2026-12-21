import { inject, onScopeDispose, provide, type InjectionKey } from 'vue'
import { useRouter } from 'vue-router'

import type { ViewPosition } from '../reader/editor'
import type { DiffBookmark, DiffPage, Source } from '../reader/reader'
import { linkedFile, type FileLink } from './links'

const visitSchemaVersion = 1

type Destination =
  | { kind: 'directory'; path: string }
  | { kind: 'file'; pane: number; position?: ViewPosition } & Pick<Source, 'root' | 'path' | 'version'>
  | { kind: 'diff'; pane: number } & Pick<DiffPage, 'root' | 'repositoryPath' | 'scope' | 'path'>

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
    const entry = history.state.visit as (Visit & { schemaVersion: number }) | undefined
    const visit = !file && entry?.schemaVersion === visitSchemaVersion ? entry : undefined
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

  // Jumping from the other pane can record its visible Diff and then the
  // source in one turn. Concurrent router pushes would cancel the first visit.
  let written: Promise<unknown> = Promise.resolve()
  return function write(root?: string, visit?: Visit) {
    const replace = incomingLink
    incomingLink = false
    const push = () => router.push({
      path: '/', query: { folder: root }, force: true, replace,
      state: { visit: visit ? { ...visit, schemaVersion: visitSchemaVersion } : null },
    })
    written = written.then(push, push)
  }
}

type Bookmark = {
  origin?: number | 'recent' | 'changes'
  position?: ViewPosition
  diff?: DiffBookmark
  list?: { path: string; cursor: string; offset: number }
}

export interface NavigationSnapshot {
  position: number
  step: number
  last: number
  arrived: boolean
  bookmarks: [number, Bookmark][]
}

export function useNavigation(
  initial: Visit | undefined,
  snapshotAtExit: NavigationSnapshot | undefined,
  write: (visit: Visit) => void,
) {
  const router = useRouter()
  // A new same-root link may reuse the tabs, but has its own browser history entry.
  const saved = initial && snapshotAtExit?.step === initial.step &&
    snapshotAtExit.position === router.options.history.state.position ? snapshotAtExit : undefined
  const bookmarks = new Map(saved?.bookmarks)
  let displayed = saved?.arrived ? initial : undefined
  let step = initial?.step ?? -1
  let last = saved?.last ?? step

  function snapshot(): NavigationSnapshot {
    return {
      position: router.options.history.state.position as number,
      step, last, arrived: !!displayed,
      // Editor snapshots belong to the live workspace, not browser storage.
      bookmarks: Array.from(bookmarks, ([id, { diff, ...rest }]) => [id, rest]),
    }
  }

  function traverse(visit: Visit, delta: number) {
    // The same root can have been opened again after visiting a different root.
    if (visit.step - step !== delta) return false
    displayed = undefined
    step = visit.step
    last = Math.max(last, step)
    return true
  }

  function record(target: Destination, from?: 'files' | 'recent' | 'changes') {
    const origin = displayed?.kind === 'directory' ? displayed.step : displayed && bookmarks.get(displayed.step)?.origin
    step++
    for (let i = step; i <= last; i++) bookmarks.delete(i)
    last = step
    displayed = { ...target, step }
    const source = from === 'files' ? (typeof origin === 'number' ? origin : undefined) : from ?? origin
    bookmarks.set(step, target.kind === 'directory' ? {} : { origin: source })
    write(displayed)
  }

  function restored(visit: Visit) {
    displayed = visit
    if (!bookmarks.has(visit.step)) bookmarks.set(visit.step, {})
  }

  function returnTo(origin: number) {
    router.go(origin - step)
  }

  return {
    get displayed() { return displayed },
    get current() { return displayed && bookmarks.get(displayed.step) },
    get destination() { return bookmarks.get(step) },
    snapshot, record, traverse, restored, returnTo,
  }
}
