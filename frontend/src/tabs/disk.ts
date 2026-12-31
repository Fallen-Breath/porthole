import {
  decodeFile, readFile, type FileContent, type ReadProgress, type TextEncoding, type UnsupportedFile,
} from '../api/file'
import { openingSample, type SegmentError } from '../api/segment'
import type { Location } from '../files/directory'
import type { ViewPosition } from '../reader/editor'
import { loadViews } from '../reader/loadViews'
import { fileInfo, type DiskAction, type ReadingTarget, type Source } from '../reader/reader'
import type { TextWindow } from '../reader/segments/window'
import type { ReadingTab } from './tabs'

export type TabPosition = (tab: ReadingTab) => ViewPosition | undefined

export function diskContent(file?: Source) {
  const content = file?.content
  return content && ('etag' in content || 'window' in content) ? content : undefined
}

type DiskContent = NonNullable<ReturnType<typeof diskContent>>

type DiskInfo = FileContent | UnsupportedFile | TextWindow['info']

export function diskInfo(file?: Source): DiskInfo | undefined {
  const info = fileInfo(file)
  return info && 'etag' in info ? info : undefined
}

export function setReadError(file: Source, error?: Source['refreshError'], action?: DiskAction) {
  file.refreshError = error
  file.retryRead = action
  if (error === 'tooLarge' || error === 'notFound') file.changed = true
}

function manualEncoding(info: DiskInfo) {
  if ('manual' in info && info.manual) return info.encoding
}

// Opening and refreshing a tab use the same file-size policy.
// Only a response that is actually installed will change the tab's contents.
export async function readDisk(
  location: Location, signal: AbortSignal, getEncoding: () => TextEncoding | undefined,
  position: () => ReadingTarget['position'],
  options: { cached?: DiskInfo; allowLongScan?: boolean; progress?: ReadProgress } = {},
): Promise<DiskContent | SegmentError | 'changed' | 'tooLarge' | 'notModified'> {
  const { cached, allowLongScan = false, progress } = options
  const boundary = getEncoding()
  const reusable = cached && (manualEncoding(cached) === boundary || 'bytes' in cached)
  const result = await readFile(location, signal, progress ? { full: true, progress }
    : { encoding: boundary, etag: reusable ? cached.etag : undefined })
  signal.throwIfAborted()
  const choice = getEncoding()
  if (result === 'notModified' && cached && manualEncoding(cached) !== choice) {
    if ('bytes' in cached) return decodeFile(cached, choice)
    return readDisk(location, signal, getEncoding, position, { allowLongScan })
  }
  if (typeof result === 'string') return result
  if (!('head' in result)) return decodeFile(result, choice)
  const sample = openingSample(result, boundary ?? 'utf-8', choice)
  if (typeof sample === 'string' || 'error' in sample) return sample
  const views = await loadViews
  signal.throwIfAborted()
  if (!views) return 'unavailable' as const
  const { root, path } = location
  return views.openSegments({ root, path }, sample, !!choice, position, signal, allowLongScan)
}
