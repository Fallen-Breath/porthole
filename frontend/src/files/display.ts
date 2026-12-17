import { File, FileCode, FileText, Folder, FolderOpen, Image } from '@lucide/vue'
import { computed } from 'vue'

import type { DirectoryEntry } from '../api/directory'
import { currentLocale, preference } from '../preferences'
import type { Directory } from './directory'

export const view = preference('porthole.files.view', ['tree', 'list'] as const, 'tree')
export const compact = preference('porthole.files.compact', [true, false], true)
export const sortFields = ['name', 'size', 'modified'] as const
export const sortBy = preference('porthole.files.sort', sortFields, 'name')
export const descending = preference('porthole.files.descending', [true, false], false)
export const foldersFirst = preference('porthole.files.foldersFirst', [true, false], true)
export const showHidden = preference('porthole.files.showHidden', [true, false], true)

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export const modifiedDate = computed(() => new Intl.DateTimeFormat(currentLocale.value, {
  dateStyle: 'medium', timeStyle: 'short',
}))

export function formatSize(n: number) {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(n, 1)) / 10))
  return Number((n / 1024 ** i).toFixed(1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
}

export function isFolder(item: DirectoryEntry) {
  return item.info?.kind === 'directory'
}

// Recent files have only an access path, without a directory listing.
export function fileIcon(entry: DirectoryEntry | string, expanded = false) {
  if (typeof entry !== 'string' && isFolder(entry)) return expanded ? FolderOpen : Folder
  const name = typeof entry === 'string' ? entry : entry.name
  if (/\.(png|svg|webp|gif|jpe?g)$/i.test(name)) return Image
  if (/\.(json|toml|vue|[jt]sx?|go|java|py|rs|c(pp)?|css|html|sh)$/i.test(name)) return FileCode
  return typeof entry === 'string' || entry.info?.kind === 'file' ? FileText : File
}

// Keep the opening position even if a virtual row is replaced while the panel is open.
export function actionAnchor(event: MouseEvent | KeyboardEvent) {
  if (event instanceof KeyboardEvent) return (event.currentTarget as HTMLElement).getBoundingClientRect()
  const pointer = event instanceof PointerEvent ? event.pointerType : ''
  if (pointer === 'touch' || (!pointer && event.detail && matchMedia('(pointer: coarse)').matches)) return
  if (event.type === 'contextmenu') return new DOMRect(event.clientX, event.clientY, 0, 0)
  return (event.currentTarget as HTMLElement).getBoundingClientRect()
}

export function missingLinkTarget(item: DirectoryEntry) {
  return !!item.link && item.error === 'notFound'
}

export function compactChild(directory: Directory) {
  const { entries, incomplete } = directory.listing
  const item = entries[0]
  if (!compact.value || incomplete || entries.length !== 1 || !item || !isFolder(item) || item.link || item.error) return
  if (showHidden.value || !item.name.startsWith('.')) return item
}

// Keep the existing natural order within each match group.
export function matchingFolders(folders: DirectoryEntry[], prefix: string) {
  const lower = prefix.toLowerCase()
  const exact: DirectoryEntry[] = []
  const partial: DirectoryEntry[] = []
  for (const item of folders) {
    const name = item.name.toLowerCase()
    if (item.name === prefix) exact.unshift(item)
    else if (name === lower) exact.push(item)
    else if (name.startsWith(lower)) partial.push(item)
  }
  return exact.concat(partial)
}

// The picker always exposes hidden folders, independently of the files view.
export function visibleEntries(entries: DirectoryEntry[], selecting = false, reveal?: string) {
  const key = selecting ? 'name' : sortBy.value
  const direction = !selecting && descending.value ? -1 : 1
  const group = selecting || foldersFirst.value
  const hidden = showHidden.value
  const items = selecting
    ? entries.filter(item => isFolder(item) || item.error)
    : entries.filter(item => hidden || item.name === reveal || !item.name.startsWith('.'))

  return items.sort((a, b) => {
    if (group && isFolder(a) !== isFolder(b)) return isFolder(a) ? -1 : 1
    if (key !== 'name') {
      const left = key === 'size' && a.info?.kind !== 'file' ? undefined : a.info?.[key]
      const right = key === 'size' && b.info?.kind !== 'file' ? undefined : b.info?.[key]
      if (left !== undefined && right !== undefined && left !== right) return (left - right) * direction
      if (left !== right) return left === undefined ? 1 : -1
    }
    const byName = order.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    return key === 'name' ? byName * direction : byName
  })
}
