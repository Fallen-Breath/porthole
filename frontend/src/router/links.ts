import { stringifyQuery, type LocationQuery } from 'vue-router'

import type { Location } from '../files/directory'

export type Coordinates = { line: number; column: number }
export type FileLink = { path: string; position?: Coordinates }

export function fileLink({ root, path }: Location, position?: Coordinates) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.search = stringifyQuery({ folder: root, file: path, ...position })
  return url.href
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
