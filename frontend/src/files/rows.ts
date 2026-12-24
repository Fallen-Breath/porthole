import type { DirectoryEntry, DirectoryListing } from '../api/directory'
import { childOf, type Directory } from './directory'
import { compactChild, visibleEntries } from './listing'

export interface Part {
  path: string
  item: DirectoryEntry
  refreshError?: Directory['refreshError']
}

export interface FileRow extends Part {
  parts: Part[]
  parent: number
  level: number
  position: number
  siblings: number
  expanded: boolean
  status?: 'onlyHidden' | 'noneShown' | 'emptyFolder' | 'incomplete' | 'interrupted'
}

export function listingWarning(listing: DirectoryListing, count: number) {
  if (!listing.incomplete) return
  if (listing.readError) return 'interrupted'
  return count ? 'incomplete' : 'noneShown'
}

export function fileRows(root: Directory, branches?: ReadonlyMap<string, Directory>, folders?: DirectoryEntry[], reveal = '') {
  const rows: FileRow[] = []
  const indices = new Map<string, number>()

  function visit(directory: Directory, parent: number, level: number) {
    const prefix = directory.path ? directory.path + '/' : ''
    const keep = reveal.startsWith(prefix) ? reveal.slice(prefix.length).split('/')[0] : undefined
    const items = folders ?? visibleEntries(directory.listing.entries, false, keep)
    if (parent >= 0) {
      const warning = listingWarning(directory.listing, items.length)
      if (warning) rows[parent]!.status = warning
      else if (!items.length) rows[parent]!.status = directory.listing.entries.length ? 'onlyHidden' : 'emptyFolder'
    }
    for (const [i, item] of items.entries()) {
      const index = rows.length
      let leaf = { item, path: childOf(directory, item.name).path }
      const parts: Part[] = [leaf]
      let folder = branches?.get(leaf.path)
      while (folder) {
        const only = compactChild(folder)
        if (!only) break
        const path = childOf(folder, only.name).path
        // Keep an unreadable or cancelled child separate so the parent can still collapse.
        const next = branches?.get(path)
        if (!next) break
        leaf = { item: only, path }
        parts.push(leaf)
        folder = next
      }
      for (const part of parts) {
        indices.set(part.path, index)
        part.refreshError = branches?.get(part.path)?.refreshError
      }
      rows.push({ ...leaf, parts, parent, level, position: i + 1, siblings: items.length, expanded: !!folder })
      if (folder) visit(folder, index, level + 1)
    }
  }
  visit(root, -1, 1)
  return { rows, indices }
}
