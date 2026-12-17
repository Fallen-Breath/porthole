import { onScopeDispose, shallowRef, useId, watch, type Ref } from 'vue'

import type { DirectoryEntry } from '../api/directory'
import { readFile, type FileContent, type FileReadError } from '../api/file'
import { onLoginDismissed, session } from '../auth/session'
import { displayPath } from '../files/directory'
import { useNotices } from '../notices'
import { preference } from '../preferences'
import type { ReadingPosition } from './editor'

export const wrap = preference('porthole.reader.wrap', [true, false], true)

export interface OpenFile {
  path: string
  fromRecent: boolean
  item?: DirectoryEntry
}

export interface Source extends FileContent {
  path: string
  item?: DirectoryEntry
  position?: ReadingPosition
}

type ReadError = FileReadError | 'connection' | 'unavailable'

function fileError(error: ReadError) {
  switch (error) {
    case 'changed': return 'fileChanged'
    case 'tooLarge': return 'largeFile'
    case 'binary': return 'binaryFile'
    case 'encoding': return 'unsupportedEncoding'
    case 'invalidPath': return 'notFile'
    case 'notFound': return 'fileMissing'
    default: return 'folderError.' + error
  }
}

export function useFileOpening(
  root: string,
  current: (path: string) => Source | undefined,
  foreground: () => boolean,
  recentVisible: Ref<boolean>,
  opened: (file: Source, fromRecent: boolean) => void,
) {
  const notices = useNotices()
  const noticeKey = 'open-file-' + useId()
  const pending = shallowRef<OpenFile>()
  const unsupported = shallowRef<{ path: string; item?: DirectoryEntry; message: string; size?: number }>()
  const recentFailure = shallowRef<{ path: string; message: string }>()

  function cancelRecent() {
    if (pending.value?.fromRecent) pending.value = undefined
    recentFailure.value = undefined
  }

  function cancel() {
    pending.value = undefined
    unsupported.value = undefined
    recentFailure.value = undefined
    notices.close(noticeKey)
  }
  onScopeDispose(cancel)

  function open(target: OpenFile) {
    if (pending.value?.path === target.path && pending.value.fromRecent === target.fromRecent) return
    cancel()
    pending.value = target
  }

  onLoginDismissed(() => { pending.value = undefined })

  watch([pending, () => session.state], async ([target, state], _, onCleanup) => {
    if (!target) return
    if (state === 'expired') return session.requestLogin()
    if (state !== 'authenticated' && state !== 'disabled') return

    const { path, fromRecent } = target
    const previous = current(path)
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    const { signal } = controller
    try {
      const result = await readFile({ root, path }, signal, previous?.version)
      if (signal.aborted || pending.value !== target) return
      if (result === 'unauthenticated') return session.expire()

      pending.value = undefined
      if (result === 'unchanged' || (typeof result !== 'string' && 'text' in result)) {
        const content = result === 'unchanged' ? previous! : result
        opened({ ...content, path, item: target.item }, fromRecent)
        return
      }

      const error = typeof result === 'string' ? result : result.error
      const message = fileError(error)
      if (error === 'binary' || error === 'encoding' || error === 'tooLarge') {
        if (!foreground()) return notices.show(noticeKey, { path: displayPath(path), message })
        unsupported.value = { path, item: target.item, message, size: typeof result === 'string' ? undefined : result.size }
      } else if (fromRecent && recentVisible.value) {
        recentFailure.value = { path, message }
      } else {
        notices.show(noticeKey, { path: displayPath(path), message, retry: () => open(target) })
      }
    } catch (error) {
      if (!signal.aborted) throw error
    }
  })

  return { pending, unsupported, recentFailure, open, cancel, cancelRecent }
}
