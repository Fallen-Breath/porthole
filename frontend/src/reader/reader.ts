import type { DirectoryEntry } from '../api/directory'
import type { FileContent, FileReadError, UnsupportedFile } from '../api/file'
import type { Comparison, DiffScope } from '../api/git'
import { absolutePath, relativePath } from '../files/directory'
import { preference } from '../preferences'
import type { EditorSnapshot, ReadingPosition, ViewPosition } from './editor'

export const wrap = preference('porthole.reader.wrap', [true, false], true)
export const diffWrap = preference('porthole.diff.wrap', [true, false], true)

export interface ReadingTarget {
  position?: { line: number; column: number } | ViewPosition
  arrived: (position?: ViewPosition) => void
}

export interface Source {
  // Only files outside the opened folder need their own path base.
  root?: string
  scope?: never
  content?: FileContent | UnsupportedFile
  path: string
  item?: DirectoryEntry
  position?: ReadingPosition | ViewPosition
  refreshError?: ReadError
}

export interface DiffPage {
  root: string
  repositoryPath: string
  path: string
  scope: DiffScope
  content: Comparison
  position?: EditorSnapshot
}

export type ReadingPage = Source | DiffPage

export function localFile(page?: ReadingPage): page is Source & { root?: never } {
  return !!page && !page.root
}

export function tabPath(page: ReadingPage, folder: string) {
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
