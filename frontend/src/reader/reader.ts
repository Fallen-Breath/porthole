import type { DirectoryEntry } from '../api/directory'
import type { FileContent, FileReadError, UnsupportedFile } from '../api/file'
import type { Comparison, DiffScope, DiffSide } from '../api/git'
import { absolutePath, relativePath } from '../files/directory'
import type { ReviewFilter, ReviewOrder } from '../git/reviewOrder'
import { preference } from '../preferences'
import type { EditorSnapshot, ReadingPosition, ViewPosition } from './editor'

export const wrap = preference('porthole.reader.wrap', [true, false], true)
export const diffWrap = preference('porthole.diff.wrap', [true, false], true)

export interface ReadingTarget {
  position?: { line: number; column: number } | ViewPosition
  arrived: (position?: ViewPosition) => void
}

export type SourceVersion = {
  repositoryPath: string
  blob: string
  commit?: string
}

export interface Source {
  // Originals and files outside the opened folder use their own path base.
  root?: string
  scope?: never
  version?: SourceVersion
  content?: FileContent | UnsupportedFile | { text: string; size: number }
  path: string
  item?: DirectoryEntry
  position?: ReadingPosition | ViewPosition
  paused?: boolean
  changed?: boolean
  refreshError?: ReadError
}

export type SourceChoice = { side: 'old' | 'new'; line?: number; blob?: string }

export interface DiffTarget {
  root: string
  repositoryPath: string
  path: string
  scope: DiffScope
}

export interface DiffPage extends DiffTarget {
  order?: ReviewOrder
  content: Comparison
  updated: number
  elapsedMs: number
  paused?: boolean
  changed?: boolean
  context?: DiffContext
  position?: DiffPosition & { editor?: EditorSnapshot }
  refreshError?: string
}

export interface UnloadedDiff extends DiffTarget {
  content?: never
  paused?: never
  filter?: ReviewFilter
  bookmark?: DiffBookmark
}

export type DiffPoint = { old: number; next: number; column: number }
export type DiffPosition = { cursor: DiffPoint; top: DiffPoint; left: number; side?: SourceChoice['side'] }

export interface DiffContext {
  lines: string[]
  shown?: 'all' | Uint8Array
}

export type DiffBookmark = Pick<Comparison, 'old' | 'new'> & {
  position?: DiffPosition
  shown?: 'all' | [number, number][]
}

export type Expansion = 'all' | { first: number; last: number }

export type DiffTab = DiffPage | UnloadedDiff
export type ReadingPage = Source | DiffTab

export function canPause(page: ReadingPage) {
  return page.scope ? !!page.content?.version : !page.version && !!page.content && 'text' in page.content
}

export function diffTarget(page: DiffTab) {
  const { root, repositoryPath, scope, path } = page
  const filter = page.content ? page.order?.filter : page.filter
  return { root, repositoryPath, scope, path, filter }
}

export function tabLabel(page: Pick<Source, 'scope' | 'version'> | Pick<DiffTarget, 'scope'>, t: (key: string) => string) {
  if (page.scope) return t('git.' + page.scope)
  return page.version ? versionLabel(page.version, t) : ''
}

export function versionLabel({ commit, blob }: SourceVersion, t: (key: string) => string) {
  return t(commit ? 'git.diff.head' : 'git.diff.index') + ' ' + (commit ?? blob).slice(0, 8)
}

export function sideSource(side: DiffSide) {
  return side.source === 'head' && !side.commit ? 'git.unborn' : 'git.diff.' + side.source
}

export function sideMode(side: DiffSide) {
  if (side.mode === '120000') return 'git.diff.link'
  if (side.mode === '160000') return 'git.diff.submodule'
  return side.mode === '100755' ? 'git.diff.executable' : 'git.diff.file'
}

export function localFile(page?: ReadingPage): page is Source & { root?: never } {
  return !!page && !page.root
}

export function tabPath(page: Pick<Source, 'root' | 'path'>, folder: string) {
  if (!page.root) return page.path
  const full = absolutePath({ root: page.root, path: page.path })
  return relativePath(folder, full) ?? full
}

type ReadError = FileReadError | UnsupportedFile['error'] | 'connection' | 'unavailable'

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
