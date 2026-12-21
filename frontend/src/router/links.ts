import { stringifyQuery, type LocationQuery } from 'vue-router'

import type { DiffScope } from '../api/git'
import type { Location } from '../files/directory'

export type Coordinates = { line: number; column: number }
export type FileLink = { path: string; position?: Coordinates }
export type GitLink = { view: 'git' | 'invalid' } | { view: 'diff'; path: string; scope: DiffScope }

export function fileLink({ root, path }: Location, position?: Coordinates) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.search = stringifyQuery({ folder: root, file: path, ...position })
  return url.href
}

export function diffLink({ root, path, scope }: Location & { scope: DiffScope }) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.search = stringifyQuery({ folder: root, view: 'diff', kind: scope, file: path })
  return url.href
}

export function linkedGit({ view, kind, file }: LocationQuery): GitLink | undefined {
  if (view === undefined && kind === undefined) return
  if (view === 'git' && kind === undefined && file === undefined) return { view }
  if (view === 'diff' && typeof file === 'string' && file &&
      (kind === 'staged' || kind === 'unstaged' || kind === 'all' || kind === 'untracked')) {
    return { view, path: file, scope: kind }
  }
  // Never reinterpret a malformed comparison as an ordinary disk file.
  return { view: 'invalid' }
}

function coordinate(value: LocationQuery[string] | undefined) {
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0
}

export function linkedFile({ file, line, column }: LocationQuery): FileLink | undefined {
  if (file === undefined && line === undefined && column === undefined) return
  const path = typeof file === 'string' ? file : ''
  if (line === undefined && column === undefined) return { path }
  return { path, position: { line: coordinate(line), column: column === undefined ? 1 : coordinate(column) } }
}
