import { stringifyQuery, type LocationQuery } from 'vue-router'

import { isTextEncoding, type TextEncoding } from '../api/file'
import type { DiffScope } from '../api/git'
import type { Location } from '../files/directory'

export type Coordinates = { line: number; column: number }
export type FileLink = { path: string; position?: Coordinates; encoding?: TextEncoding }
export type GitLink = 'invalid' | (Location & { scope: DiffScope })

export function fileLink({ root, path }: Location, position?: Coordinates, encoding?: TextEncoding) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.search = stringifyQuery({ folder: root, file: path, ...position, encoding })
  return url.href
}

export function diffLink(folder: string, { root, path, scope }: Location & { scope: DiffScope }) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.search = stringifyQuery({ folder, repo: root === folder ? undefined : root, file: path, diff: scope })
  return url.href
}

export function linkedGit({ folder, repo, file, diff, view, kind, line, column }: LocationQuery): GitLink | undefined {
  // Never reinterpret a malformed comparison as an ordinary disk file.
  if (view !== undefined || kind !== undefined) return 'invalid'
  if (diff === undefined && repo === undefined) return
  if (diff !== 'staged' && diff !== 'unstaged' && diff !== 'all' && diff !== 'untracked') return 'invalid'
  const root = repo === undefined ? folder : repo
  if (typeof root !== 'string' || !root.startsWith('/') || root.includes('\0') ||
      typeof file !== 'string' || file.includes('\0') || file.split('/').some(part => !part || part === '.' || part === '..') ||
      line !== undefined || column !== undefined) return 'invalid'
  return { root, path: file, scope: diff }
}

function coordinate(value: LocationQuery[string] | undefined) {
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0
}

export function linkedFile({ file, line, column, encoding }: LocationQuery): FileLink | undefined {
  if (file === undefined && line === undefined && column === undefined) return
  const path = typeof file === 'string' ? file : ''
  const link: FileLink = { path }
  if (isTextEncoding(encoding)) link.encoding = encoding
  if (line !== undefined || column !== undefined) {
    link.position = { line: coordinate(line), column: column === undefined ? 1 : coordinate(column) }
  }
  return link
}
