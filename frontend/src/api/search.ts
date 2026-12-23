import { fileErrors } from './directory'

export interface FileSearchRequest {
  root: string
  query: string
  useGitignore?: boolean
  includeHidden?: boolean
}

export interface FileSearchResult {
  paths: string[]
  // Counts all matches found so far, including those outside the first 200.
  matched: number
  end: 'complete' | 'incomplete' | 'timeout'
}

const searchErrors = [...fileErrors, 'rgMissing', 'rgVersion', 'busy', 'timeout'] as const
export type FileSearchError = (typeof searchErrors)[number] | 'unauthenticated' | 'unavailable' | 'connection'

export async function searchFiles(
  request: FileSearchRequest,
  signal: AbortSignal,
): Promise<FileSearchResult | FileSearchError> {
  try {
    const response = await fetch('/api/search/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Porthole-Request': '1' },
      body: JSON.stringify(request),
      redirect: 'manual',
      cache: 'no-store',
      signal,
    })
    if (response.status === 401) return 'unauthenticated'
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) return 'unavailable'
    if (!response.ok) {
      const error: (typeof searchErrors)[number] = await response.json()
      return searchErrors.includes(error) ? error : 'unavailable'
    }
    const result: FileSearchResult = await response.json()
    if (!Array.isArray(result?.paths) || !Number.isSafeInteger(result.matched) || result.matched < result.paths.length ||
      !['complete', 'incomplete', 'timeout'].includes(result.end)) return 'unavailable'
    return result
  } catch (error) {
    signal.throwIfAborted()
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}
