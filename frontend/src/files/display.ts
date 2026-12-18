import { File, FileCode, FileText, Folder, FolderOpen, Image } from '@lucide/vue'
import { computed } from 'vue'

import type { DirectoryEntry } from '../api/directory'
import { currentLocale } from '../preferences'
import { isFolder } from './directory'

export const modifiedDate = computed(() => new Intl.DateTimeFormat(currentLocale.value, {
  dateStyle: 'medium', timeStyle: 'short',
}))

export function formatSize(n: number) {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(n, 1)) / 10))
  return Number((n / 1024 ** i).toFixed(1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
}

// Recent files have only an access path, without a directory listing.
export function fileIcon(entry: DirectoryEntry | string, expanded = false) {
  if (typeof entry !== 'string' && isFolder(entry)) return expanded ? FolderOpen : Folder
  const name = typeof entry === 'string' ? entry : entry.name
  if (/\.(png|svg|webp|gif|jpe?g)$/i.test(name)) return Image
  if (/\.(json|toml|vue|[jt]sx?|go|java|py|rs|c(pp)?|css|html|sh)$/i.test(name)) return FileCode
  return typeof entry === 'string' || entry.info?.kind === 'file' ? FileText : File
}

export function isTouch(event: MouseEvent) {
  const pointer = event instanceof PointerEvent ? event.pointerType : ''
  return pointer ? pointer === 'touch' : event.detail > 0 && matchMedia('(pointer: coarse)').matches
}

// Keep the opening position even if a virtual row is replaced while the panel is open.
export function actionAnchor(event: MouseEvent | KeyboardEvent) {
  if (event instanceof KeyboardEvent) return (event.currentTarget as HTMLElement).getBoundingClientRect()
  if (isTouch(event)) return
  if (event.type === 'contextmenu') return new DOMRect(event.clientX, event.clientY, 0, 0)
  return (event.currentTarget as HTMLElement).getBoundingClientRect()
}
