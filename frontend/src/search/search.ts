import { computed, onScopeDispose, reactive, shallowRef, watch } from 'vue'

import { searchContent, type ContentFile, type ContentSearchBatch } from '../api/contentSearch'
import { searchFiles, type FileSearchResult } from '../api/search'
import { preference } from '../preferences'
import type { SourcePosition } from '../reader/reader'
import { useSearchRequest } from './request'

export type SearchMode = 'content' | 'files'
type MatchOption = 'caseSensitive' | 'wholeWord' | 'regex'
export type SearchPreferences = { useGitignore: boolean; includeHidden: boolean }
export type PathFilters = { subdir: string; include: string; exclude: string }
export type SearchSelection = { path: string; line?: number }
export type SearchTarget = { path: string; position?: SourcePosition }

interface FileQuery {
  query: string
  preferences: SearchPreferences
  selected?: SearchSelection
}

interface ContentQuery {
  query: string
  preferences: SearchPreferences
  filters: PathFilters
  match: Record<MatchOption, boolean>
  selected?: SearchSelection
}

export interface SearchSnapshot {
  mode: SearchMode
  files: FileQuery
  content: ContentQuery
}

export const useGitignore = preference('porthole.search.useGitignore', [true, false], true)
export const includeHidden = preference('porthole.search.includeHidden', [true, false], true)
export const searchDefaults = reactive({ useGitignore, includeHidden })

export function fileTarget(input: string) {
  const suffix = /^(.+?):(\d+)(?::(\d*))?$/.exec(input)
  if (!suffix) return { query: input }
  return { query: suffix[1]!, position: { line: Number(suffix[2]), column: Number(suffix[3] || 1) } }
}

// Give short prefixes more time to grow without requiring a minimum query length.
function searchDelay(query: string, base: number) {
  if (/^.$/su.test(query)) return Math.max(base, 500)
  if (/^..$/su.test(query)) return Math.max(base, 300)
  return base
}

export function useFileSearch(root: string, initial?: FileQuery) {
  const input = reactive<FileQuery>({ query: '', preferences: { ...searchDefaults }, ...initial })
  const keyword = computed(() => fileTarget(input.query).query)
  const result = shallowRef<FileSearchResult>()
  let delay = 160
  const request = useSearchRequest(async signal => {
    const response = await searchFiles({ root, query: keyword.value, ...input.preferences }, signal)
    signal.throwIfAborted()
    result.value = typeof response === 'string' ? undefined : response
    if (typeof response === 'string') return response
    if (response.end === 'complete') delay = Math.max(100, Math.min(300, response.elapsedMs))
    return response.end
  })

  // Moving the destination within the same file leaves the candidates intact.
  watch([keyword, input.preferences], ([query]) => {
    input.selected = undefined
    if (query) request.schedule(searchDelay(query, delay))
    else {
      request.reset()
      result.value = undefined
    }
  })

  function submit() {
    if (!input.query || request.busy.value) return
    void request.start()
  }

  // A cancelled replacement (including dismissed sign-in) cannot expose stale candidates.
  watch(request.status, status => {
    if (status === 'stopped') result.value = undefined
  })

  return { mode: 'files' as const, input, result, request, submit, stop: request.stop }
}

export interface ContentResults {
  files: Map<string, ContentFile>
  count: number
}

function patterns(value: string) {
  return value.split('\n').filter(Boolean)
}

function subdirectory(value: string) {
  const path = value.replace(/^\.\//, '').replace(/\/+$/, '')
  return path === '.' ? '' : path
}

export function useContentSearch(root: string, initial?: ContentQuery) {
  const input = reactive<ContentQuery>({
    query: '',
    preferences: { ...searchDefaults },
    filters: { subdir: '', include: '', exclude: '' },
    match: { caseSensitive: false, wholeWord: false, regex: false },
    ...initial,
  })
  const result = shallowRef<ContentResults>()
  let frame = 0
  let pending: ContentResults | undefined

  function publish() {
    cancelAnimationFrame(frame)
    frame = 0
    if (pending) result.value = pending
    pending = undefined
  }

  const request = useSearchRequest(async signal => {
    const files = new Map<string, ContentFile>()
    let count = 0

    function receive(batch: ContentSearchBatch) {
      for (const file of batch.files) {
        count += file.lines.length
        const previous = files.get(file.path)
        if (previous) previous.lines.push(...file.lines)
        else files.set(file.path, file)
      }
      pending = { files, count }
      if (!frame) frame = requestAnimationFrame(publish)
    }

    const { subdir, include, exclude } = input.filters
    const response = await searchContent({
      root, query: input.query, ...input.preferences, ...input.match, subdir: subdirectory(subdir),
      include: patterns(include), exclude: patterns(exclude),
    }, signal, receive)
    if (!signal.aborted) publish()
    return typeof response === 'string' ? response : response.end
  })

  function clearResults() {
    cancelAnimationFrame(frame)
    frame = 0
    pending = undefined
    result.value = undefined
  }

  watch([() => input.query, input.preferences, input.filters, input.match], () => {
    clearResults()
    input.selected = undefined
    if (input.query) request.schedule(searchDelay(input.query, 400))
    else request.reset()
  })

  function submit() {
    if (!input.query || request.busy.value) return
    clearResults()
    void request.start()
  }

  function stop() {
    request.stop()
    publish()
  }

  onScopeDispose(() => cancelAnimationFrame(frame))
  return { mode: 'content' as const, input, result, request, submit, stop }
}
