import { postSearch, searchErrors, type SearchError, type SearchHighlight, type SearchScope } from './search.ts'

export interface ContentSearchRequest extends SearchScope {
  query: string
  subdir?: string
  // Globs with a directory component are relative to the selected search directory.
  include?: string[]
  exclude?: string[]
  caseSensitive?: boolean
  wholeWord?: boolean
  regex?: boolean
}

export interface ContentMatch {
  // One-based column and length in Unicode code points of the search text.
  column: number
  length: number
  // Omitted when the line is ASCII through the end of the first match.
  firstNonAscii?: 'before' | 'inside'
}

export interface ContentLine {
  line: number
  firstMatch?: ContentMatch
  // The number of ranges reported by ripgrep, absent for a line-only hit.
  matches?: number
  preview: string
  previewColumn: number
  clippedEnd?: boolean
  highlights: SearchHighlight[]
}

export interface ContentFile {
  path: string
  lines: ContentLine[]
}

export interface ContentSearchBatch {
  // Append lines by path. A file can span multiple batches.
  files: ContentFile[]
}

const endings = ['complete', 'incomplete', 'limit', 'pathLimit', 'recordLimit', 'timeout', 'readFailed'] as const

export interface ContentSearchEnd {
  end: (typeof endings)[number]
}

export type ContentSearchError = SearchError | 'invalidPattern' | 'invalidGlob'

const contentErrors = [...searchErrors, 'invalidPattern', 'invalidGlob'] as const

export async function searchContent(
  request: ContentSearchRequest,
  signal: AbortSignal,
  receive: (batch: ContentSearchBatch) => void,
): Promise<ContentSearchEnd | ContentSearchError> {
  const idle = new AbortController()
  let timer: number | undefined
  function progress() {
    window.clearTimeout(timer)
    // A sparse query may have no results during the server's entire two-minute search.
    timer = window.setTimeout(() => idle.abort(), 135_000)
  }
  progress()
  try {
    const response = await postSearch('content', request, AbortSignal.any([signal, idle.signal]))
    if (response.status === 401) return 'unauthenticated'
    const type = response.headers.get('Content-Type')
    if (!response.ok) {
      if (!type?.startsWith('application/json')) return 'unavailable'
      const error: (typeof contentErrors)[number] = await response.json()
      return contentErrors.includes(error) ? error : 'unavailable'
    }
    if (!response.body || !type?.startsWith('application/x-ndjson')) return 'unavailable'
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let pending = ''
    let end: ContentSearchEnd | undefined
    for (;;) {
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      if (done) return !pending && end ? end : 'connection'
      const lines = (pending + value).split('\n')
      pending = lines.pop()!
      for (const line of lines) {
        signal.throwIfAborted()
        if (end) return 'unavailable'
        const batch: ContentSearchBatch | ContentSearchEnd = JSON.parse(line)
        if ('end' in batch) {
          if (!endings.includes(batch.end)) return 'unavailable'
          end = batch
        } else {
          if (!Array.isArray(batch.files)) return 'unavailable'
          receive(batch)
        }
        progress()
      }
    }
  } catch (error) {
    signal.throwIfAborted()
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  } finally {
    window.clearTimeout(timer)
    idle.abort()
  }
}
