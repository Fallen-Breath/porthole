import type { DirectoryEntry } from '../api/directory'
import type { FileContent, FileReadError, UnsupportedFile } from '../api/file'
import { preference } from '../preferences'
import type { ReadingPosition, ViewPosition } from './editor'

export const wrap = preference('porthole.reader.wrap', [true, false], true)

export interface ReadingTarget {
  position?: { line: number; column: number } | ViewPosition
  arrived: (position?: ViewPosition) => void
}

export interface Source {
  content?: FileContent | UnsupportedFile
  path: string
  item?: DirectoryEntry
  position?: ReadingPosition | ViewPosition
  refreshError?: ReadError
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
