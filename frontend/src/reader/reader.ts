import { onScopeDispose, shallowRef, useId, watch, type Ref } from 'vue'

import type { DirectoryEntry } from '../api/directory'
import { readFile, type FileContent, type FileReadError } from '../api/file'
import { onLoginDismissed, session } from '../auth/session'
import { displayPath } from '../files/directory'
import { useNotices } from '../notices'
import { preference } from '../preferences'
import type { ReadingPosition, ViewPosition } from './editor'

export const wrap = preference('porthole.reader.wrap', [true, false], true)

export type OpenFile = { path: string; item?: DirectoryEntry; retrying?: boolean } & (
  | { from: 'files' | 'recent' | 'tab'; retry: () => void }
  | { from: 'refresh' }
  | { from: 'resume' }
  | { from: 'navigation'; opened: () => void }
)

export interface ReadingTarget {
  position?: { line: number; column: number } | ViewPosition
  arrived: (position?: ViewPosition) => void
}

export interface Source {
  content?: FileContent
  path: string
  item?: DirectoryEntry
  position?: ReadingPosition | ViewPosition
  refreshError?: ReadError
}

type ReadError = FileReadError | 'connection' | 'unavailable'

export function fileError(error: ReadError) {
  switch (error) {
    case 'changed': return 'reader.error.changed'
    case 'tooLarge': return 'reader.error.tooLarge'
    case 'binary': return 'reader.error.binary'
    case 'encoding': return 'reader.error.encoding'
    case 'invalidPath': return 'reader.error.notFile'
    case 'notFound': return 'reader.error.notFound'
    default: return 'files.error.' + error
  }
}

export function useFileOpening(
  root: string,
  current: (path: string) => Source | undefined,
  foreground: () => boolean,
  recentVisible: Ref<boolean>,
  opened: (file: Source, request: OpenFile) => void,
) {
  const notices = useNotices()
  const noticeKey = 'open-file-' + useId()
  const navigationKey = noticeKey + '-navigation'
  const pending = shallowRef<OpenFile>()
  const refreshed = shallowRef<Source>()
  let refreshTimer: number | undefined
  const unsupported = shallowRef<{ path: string; item?: DirectoryEntry; message: string; size?: number }>()
  const recentFailure = shallowRef<{ path: string; message: string }>()

  function cancelRecent() {
    if (pending.value?.from === 'recent') pending.value = undefined
    recentFailure.value = undefined
  }

  function cancelNavigation() {
    if (pending.value?.from === 'navigation') pending.value = undefined
    // A failed read has no pending request, but its retry still belongs to the old visit.
    notices.close(navigationKey)
  }

  function cancel() {
    window.clearTimeout(refreshTimer)
    refreshed.value = undefined
    pending.value = undefined
    unsupported.value = undefined
    recentFailure.value = undefined
    notices.close(noticeKey)
    notices.close(navigationKey)
  }
  onScopeDispose(cancel)

  function open(target: OpenFile) {
    if (pending.value?.path === target.path && pending.value.from === target.from) return
    cancel()
    pending.value = target
  }

  onLoginDismissed(() => { pending.value = undefined })

  watch([pending, () => session.state], async ([target, state], _, onCleanup) => {
    if (!target) return
    if (state === 'expired') return session.requestLogin()
    if (state !== 'authenticated' && state !== 'disabled') return

    const { path, from } = target
    const previous = current(path)
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    const { signal } = controller
    try {
      // A manual refresh must pick up edits that the weak ETag can miss.
      const etag = from === 'files' || from === 'recent' ? previous?.content?.etag : undefined
      const result = await readFile({ root, path }, signal, etag)
      if (signal.aborted || pending.value !== target) return
      if (result === 'unauthenticated') return session.expire()

      pending.value = undefined
      if (result === 'notModified' || (typeof result !== 'string' && 'text' in result)) {
        const content = result === 'notModified' ? previous!.content! : result
        if (from === 'refresh' || from === 'resume') {
          if (!previous) return
          previous.content = content
          previous.refreshError = undefined
          if (from === 'resume') return
          refreshed.value = previous
          refreshTimer = window.setTimeout(() => { refreshed.value = undefined }, 800)
        } else {
          opened({ content, path, item: target.item, position: previous?.position }, target)
        }
        return
      }

      const error = typeof result === 'string' ? result : result.error
      const message = fileError(error)
      if (previous) previous.refreshError = error
      if (from === 'resume') return
      if (from === 'refresh') {
        notices.show(noticeKey, {
          path: displayPath(path), message, retry: () => open(target),
          resolved: () => current(path) !== previous,
        })
      } else if (error === 'binary' || error === 'encoding' || error === 'tooLarge') {
        if (!foreground()) return notices.show(noticeKey, { path: displayPath(path), message })
        unsupported.value = { path, item: target.item, message, size: typeof result === 'string' ? undefined : result.size }
      } else if (from === 'recent' && recentVisible.value) {
        recentFailure.value = { path, message }
      } else if (from === 'navigation') {
        notices.show(navigationKey, {
          path: displayPath(path), message, retry: () => open({ ...target, retrying: true }),
        })
      } else notices.show(noticeKey, { path: displayPath(path), message, retry: target.retry })
    } catch (error) {
      if (!signal.aborted) throw error
    }
  })

  return { pending, refreshed, unsupported, recentFailure, open, cancel, cancelRecent, cancelNavigation }
}
