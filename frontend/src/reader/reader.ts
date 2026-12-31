import type { ContentLine } from '../api/contentSearch'
import type { DirectoryEntry } from '../api/directory'
import type { FileContent, TextEncoding, UnsupportedFile } from '../api/file'
import type { Comparison, DiffScope, DiffSide, GitReadError } from '../api/git'
import type { SegmentError } from '../api/segment'
import { absolutePath, relativePath } from '../files/directory'
import type { ReviewFilter, ReviewOrder } from '../git/reviewOrder'
import { preference, type RefreshKind } from '../preferences'
import type { EditorSnapshot, ReadingPosition, ViewPosition } from './editor'
import type { SegmentedFile } from './segments/window'

export const codeThemes = ['github', 'vscode'] as const
export const codeTheme = preference('porthole.reader.theme', codeThemes, 'github')
export const fontSize = numberPreference('porthole.reader.fontSize', 14, 10, 24, 1)
export const lineHeight = numberPreference('porthole.reader.lineHeight', 1.6, 1.2, 2, 0.1)
export const tabWidths = [2, 4, 8] as const
export const tabWidth = preference('porthole.reader.tabWidth', tabWidths, 4)
export const wrapIndents = ['none', 'same', 'extra'] as const
export const wrapIndent = preference('porthole.reader.wrapIndent', wrapIndents, 'same')
export const whitespaceModes = ['none', 'selection', 'boundary', 'trailing', 'all'] as const
export const whitespace = preference('porthole.reader.whitespace', whitespaceModes, 'selection')
export const wrap = preference('porthole.reader.wrap', [true, false], true)
export const diffWrap = preference('porthole.diff.wrap', [true, false], true)
export const ignoreWhitespace = preference('porthole.diff.ignoreWhitespace', [true, false], false)
export const showIndentGuides = preference('porthole.reader.indentGuides', [true, false], true)
export const showLineNumbers = preference('porthole.reader.lineNumbers', [true, false], true)
export const highlightSyntax = preference('porthole.reader.syntaxHighlighting', [true, false], true)

function numberPreference(key: string, initial: number, min: number, max: number, step: number) {
  const scale = 1 / step
  const value = preference(key, saved => {
    const n = Number(saved)
    if (n >= min && n <= max && Number.isInteger(n * scale)) return n
  }, initial)
  return Object.assign(value, { min, max, step })
}

type SearchPosition = Pick<ContentLine, 'line' | 'firstMatch'>
export type SourcePosition = { line: number; column: number } | SearchPosition

export function matchPosition(hit: SearchPosition, encoding: TextEncoding) {
  const match = hit.firstMatch
  const nonAscii = (encoding === 'gbk' || encoding === 'gb18030') && match?.firstNonAscii
  return {
    line: hit.line,
    column: !match || nonAscii === 'before' ? 1 : match.column,
    length: !match || nonAscii ? 0 : match.length,
  }
}

export interface EncodingControl {
  name: string
  file?: Pick<FileContent, 'encoding' | 'manual' | 'bom'>
  warning?: string
  opensLatest?: boolean
  busy: boolean
  select: (encoding?: TextEncoding) => void
}

export function encodingLabel(file: Pick<FileContent, 'encoding' | 'bom'>) {
  return file.encoding.toUpperCase() + (file.bom ? ' BOM' : '')
}

export interface ReadingTarget {
  position?: SourcePosition | ViewPosition
  arrived: (position?: ViewPosition) => void
  dismiss: () => void
}

export type SourceVersion = {
  repositoryPath: string
  blob?: string
  commit?: string
}

export type DiskAction = 'normal' | 'full' | 'fullAndPause' | { encoding?: TextEncoding }

export function readsFull(action?: DiskAction) {
  return action === 'full' || action === 'fullAndPause'
}

export interface Source {
  // Originals and files outside the opened folder use their own path base.
  root?: string
  scope?: never
  version?: SourceVersion
  content?: FileContent | UnsupportedFile | SegmentedFile | { text: string; size: number }
  path: string
  item?: DirectoryEntry
  position?: ReadingPosition | ViewPosition
  paused?: boolean
  changed?: boolean
  refreshError?: ReadError
  retryRead?: DiskAction
  updated?: number
  elapsedMs?: number
  unsupportedBlob?: string
}

export function fileInfo(file?: Source) {
  const content = file?.content
  return content && 'window' in content ? content.window.info : content
}

export type IndexPage = Source & { root: string; version: SourceVersion; elapsedMs: number }

export function isIndexPage(page: Source): page is IndexPage {
  return !!page.version && !page.version.commit && !!page.content
}

// A restored index tab resolves the path again. Only a commit keeps its blob.
export function fileTarget({ root, path, version }: Source) {
  if (version && !version.commit) version = { repositoryPath: version.repositoryPath }
  return { root, path, version }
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

export type DiffBookmark = Pick<Comparison, 'old' | 'new' | 'ignoreWhitespace'> & {
  position?: DiffPosition
  shown?: 'all' | [number, number][]
}

export type Expansion = 'all' | { first: number; last: number }

export type DiffTab = DiffPage | UnloadedDiff
export type ReadingPage = Source | DiffTab

export function canRefresh(page: ReadingPage) {
  return !!page.content && (!!page.scope || !page.version?.commit)
}

export function refreshLabel(page: ReadingPage) {
  if (page.scope) return 'git.diff.refresh'
  return page.version && !page.version.commit ? 'git.diff.refreshIndex' : 'reader.refresh'
}

export function canPause(page: ReadingPage) {
  if (page.scope) return !!page.content?.version
  return !page.version?.commit && !!page.content && (!('error' in page.content) || !!page.paused)
}

export function refreshKind(page: ReadingPage): RefreshKind {
  return page.scope || page.version ? 'git' : 'files'
}

export function hasPausedChange(page: ReadingPage) {
  return !!(page.paused && page.changed && !page.refreshError)
}

export function changeLabel(page: ReadingPage) {
  return refreshKind(page) === 'git' ? 'git.diff.changed' : 'reader.changed'
}

export function pausedChange(page: ReadingPage, t: (key: string) => string) {
  if (hasPausedChange(page)) return t(changeLabel(page))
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
  const id = commit ?? blob
  return t(commit ? 'git.diff.head' : 'git.diff.index') + (id ? ' ' + id.slice(0, 8) : '')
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

type ReadError = SegmentError | 'tooLarge' | UnsupportedFile['error'] | GitReadError

export function fileError(error: ReadError) {
  switch (error) {
    case 'tooLarge': return 'reader.full.tooLarge'
    case 'changed': return 'reader.segment.changedDuringRead'
    case 'busy': return 'reader.segment.busy'
    case 'scanLimitExceeded': return 'reader.segment.scan.open'
    case 'outOfRange': return 'reader.jump.outOfRange'
    case 'invalidRequest':
    case 'requestTooLarge': return 'reader.loadFailed'
    case 'binary': return 'reader.error.binary'
    case 'invalidPath': return 'reader.error.notFile'
    case 'notFound': return 'reader.error.notFound'
    default: return 'files.error.' + error
  }
}
