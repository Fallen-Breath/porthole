import type { ContentSearchRequest } from './contentSearch'
import { fileErrors } from './directory.ts'

export interface SearchScope {
  root: string
  useGitignore?: boolean
  includeHidden?: boolean
}

export interface FileSearchRequest extends SearchScope {
  query: string
}

// Half-open UTF-16 offsets in the relative path or the content preview.
export interface SearchHighlight {
  start: number
  end: number
}

export interface FileCandidate {
  path: string
  highlights: SearchHighlight[]
}

export interface FileSearchResult {
  files: FileCandidate[]
  // Counts all matches found so far, including those outside the first 200.
  matched: number
  end: 'complete' | 'incomplete' | 'timeout'
  // Server search time excludes waiting for a slot and writing the response.
  elapsedMs: number
}

export const searchErrors = [...fileErrors, 'rgMissing', 'rgVersion', 'busy', 'timeout', 'requestTooLarge'] as const
export type SearchError = (typeof searchErrors)[number] | 'unauthenticated' | 'unavailable' | 'connection'
export type FileSearchError = SearchError

export function postSearch(
  mode: 'files' | 'content',
  request: FileSearchRequest | ContentSearchRequest,
  signal: AbortSignal,
) {
  return fetch('/api/search/' + mode, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Porthole-Request': '1' },
    body: JSON.stringify(request),
    redirect: 'manual',
    cache: 'no-store',
    signal,
  })
}

export async function searchFiles(
  request: FileSearchRequest,
  signal: AbortSignal,
): Promise<FileSearchResult | FileSearchError> {
  try {
    const response = await postSearch('files', request, signal)
    if (response.status === 401) return 'unauthenticated'
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
    if (!response.ok) {
      const error: (typeof searchErrors)[number] = await response.json()
      return searchErrors.includes(error) ? error : 'unavailable'
    }
    const result: FileSearchResult = await response.json()
    if (!Array.isArray(result?.files) || !Number.isSafeInteger(result.matched) || result.matched < result.files.length ||
      !Number.isSafeInteger(result.elapsedMs) || result.elapsedMs < 0 ||
      !['complete', 'incomplete', 'timeout'].includes(result.end)) return 'unavailable'
    return result
  } catch (error) {
    signal.throwIfAborted()
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
