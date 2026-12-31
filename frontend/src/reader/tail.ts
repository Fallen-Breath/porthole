import { shallowReactive } from 'vue'

import { decodeText } from '../api/encoding'
import { decodeFile, type FileContent } from '../api/file'
import { readTail, type SegmentError, type TailRequest } from '../api/segment'
import type { Location } from '../files/directory'
import { shebang } from './segments/open'
import { lastPart, openWindow, type SegmentAppend, type SegmentedFile } from './segments/window'

type TailContent = FileContent | SegmentedFile

function join(before: Uint8Array, after: Uint8Array) {
  const bytes = new Uint8Array(before.length + after.length)
  bytes.set(before)
  bytes.set(after, before.length)
  return bytes
}

// Build the request from the bytes we still have. A position lookup can
// update window.info without reading any of the newly reported content.
function tailRequest({ root, path }: Location, content: TailContent, changed: boolean, allowLongScan: boolean): TailRequest {
  if ('window' in content) {
    const { tail, info } = content.window
    const part = lastPart(content.window)
    return {
      root, path, encoding: info.encoding, allowLongScan,
      knownFileState: changed ? undefined : part.fileState,
      previous: tail && { fileId: part.fileId, start: part.start, end: part.end, tailDigest: tail.tailDigest },
    }
  }
  const { fileId, encoding, fileState, tailDigest } = content
  return {
    root, path, encoding, allowLongScan, knownFileState: changed ? undefined : fileState ?? undefined,
    previous: tailDigest ? { fileId, start: 0, end: content.bytes.length, tailDigest } : undefined,
  }
}

// Prepare one update. A pending request must not mutate the page: the
// workbench decides whether this result still belongs to the active read.
export async function readLatest(
  location: Location, content: TailContent, signal: AbortSignal,
  { changed = false, allowLongScan = false } = {},
): Promise<TailContent | SegmentAppend | SegmentError | 'unchanged' | 'binary'> {
  const request = tailRequest(location, content, changed, allowLongScan)
  const window = 'window' in content ? content.window : undefined
  const result = await readTail(request, signal)
  signal.throwIfAborted()
  if (typeof result === 'string') return result
  const { tailDigest } = result
  if (result.unchanged) {
    if ('window' in content || content.fullRead || content.tailDigest) return 'unchanged'
    return { ...content, tailDigest }
  }

  const { file, segment, append, bytes } = result
  const { encoding } = request
  const info = 'window' in content ? content.window.info : content
  if (segment) {
    const first = { ...file, ...segment, end: file.size, encoding, ...decodeText(bytes, encoding, segment.start, segment.signature) }
    const next = openWindow(first, info.manual)
    next.tail = { bytes, tailDigest }
    const sameFile = file.fileId === info.fileId
    const head = 'window' in content ? content.shebang : shebang(content.text)
    const openedState = 'window' in content ? content.openedState : content.fileState
    return shallowReactive({ window: next, openedState: sameFile ? openedState : null, shebang: sameFile ? head : '' })
  }

  if (append && window) {
    const previous = lastPart(window)
    const raw = join(window.tail!.bytes, bytes)
    const start = append.split ?? previous.start
    const cut = start - previous.start
    const completed = cut ? {
      ...previous, ...file, end: start, ...decodeText(raw.subarray(0, cut), encoding, previous.start, previous.signature),
    } : undefined
    const remaining = cut ? raw.slice(cut) : raw
    const last = {
      ...file, start, end: file.size, encoding, signature: previous.signature,
      startsMidLine: completed ? !completed.text.endsWith('\n') : previous.startsMidLine,
      ...decodeText(remaining, encoding, start, previous.signature),
    }
    return { previous, completed, last, tail: { bytes: remaining, tailDigest } }
  }

  // An unchanged suffix cannot vouch for a whole file assembled from two reads.
  const whole = append && 'bytes' in content
    ? { ...file, fileState: null, bytes: join(content.bytes, bytes) }
    : { ...file, bytes }
  const next = decodeFile(whole, info.manual ? encoding : undefined)
  return 'error' in next ? next.error : { ...next, tailDigest }
}
