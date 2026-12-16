import { onScopeDispose, shallowRef, watch } from 'vue'

import type { DirectoryEntry } from '../api/directory'
import { readFile, type FileContent, type FileReadError } from '../api/file'
import { session } from '../auth/session'
import { displayPath } from '../files/directory'
import { useNotices } from '../notices'
import { preference } from '../preferences'

export const wrap = preference('porthole.reader.wrap', [true, false], true)

interface OpenFile {
  path: string
  fromRecent: boolean
  item?: DirectoryEntry
}

export type Source = FileContent & OpenFile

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

export function useFileOpening(root: string, opened: (file: Source) => void) {
  const notices = useNotices()
  const source = shallowRef<Source>()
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
    notices.close('open-file')
  }
  onScopeDispose(cancel)

  function open(target: OpenFile) {
    if (pending.value?.path === target.path && pending.value.fromRecent === target.fromRecent) return
    cancel()
    pending.value = target
  }

  watch(() => session.prompt, shown => {
    if (!shown && session.state === 'expired') cancel()
  })

  watch([pending, () => session.state], async ([target, state], _, onCleanup) => {
    if (!target) return
    if (state === 'expired') {
      session.prompt = true
      return
    }
    if (state !== 'authenticated' && state !== 'disabled') return

    const { path, fromRecent } = target
    const previous = source.value?.path === path ? source.value : undefined
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    const { signal } = controller
    try {
      const result = await readFile({ root, path }, signal, previous?.version)
      if (signal.aborted || pending.value !== target) return
      if (result === 'unauthenticated') return session.expire()

      pending.value = undefined
      if (result === 'unchanged' || (typeof result !== 'string' && 'text' in result)) {
        source.value = result === 'unchanged' ? { ...previous!, fromRecent, item: target.item } : { ...result, ...target }
        opened(source.value)
        return
      }

      const error = typeof result === 'string' ? result : result.error
      const message = fileError(error)
      if (error === 'binary' || error === 'encoding' || error === 'tooLarge') {
        unsupported.value = { path, item: target.item, message, size: typeof result === 'string' ? undefined : result.size }
      } else if (fromRecent) {
        recentFailure.value = { path, message }
      } else {
        notices.show('open-file', { path: displayPath(path), message, retry: () => open(target) })
      }
    } catch (error) {
      if (!signal.aborted) throw error
    }
  })

  return { source, pending, unsupported, recentFailure, open, cancel, cancelRecent }
}
