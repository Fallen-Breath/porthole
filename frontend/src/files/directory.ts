import type { DirectoryEntry, DirectoryListing, DirectoryRequest, FileError } from '../api/directory'

export type Location = Required<DirectoryRequest>
export interface Directory extends Location {
  listing: DirectoryListing
  refreshError?: DirectoryFailure['error']
}

export type DirectoryAction = 'initial' | 'navigate' | 'locate' | 'resume' | 'up' | 'refresh' | 'preview' | 'input' | 'open'

export interface DirectoryRead {
  target: Location
  action: DirectoryAction
}

export interface DirectoryFailure extends DirectoryRead {
  error: FileError | 'unavailable' | 'connection'
}

export function isFolder(item: DirectoryEntry) {
  return item.info?.kind === 'directory'
}

export function missingLinkTarget(item: DirectoryEntry) {
  return !!item.link && item.error === 'notFound'
}

export function absolutePath({ root, path }: Location) {
  return path ? (root === '/' ? '' : root) + '/' + path : root
}

export function relativePath(folder: string, full: string) {
  const prefix = folder === '/' ? '/' : folder + '/'
  return full.startsWith(prefix) ? full.slice(prefix.length) : undefined
}

export function rootLocation(input: string): Location {
  // Leave ".." to the server: its meaning depends on symlinks along the way.
  const root = input.replace(/\/{2,}/g, '/')
  return { root: root === '/' ? root : root.replace(/\/$/, ''), path: '' }
}

// Keep line breaks visible without changing the path used to open the entry.
export function displayPath(path: string) {
  return /[\r\n\t]/.test(path) ? JSON.stringify(path) : path
}

export function childOf({ root, path }: Location, name: string): Location {
  return { root, path: path ? path + '/' + name : name }
}

// The picker can change roots while ascending, so compare the full access paths.
export function childOnReturn(from: Location | undefined, to: Location) {
  if (!from) return ''
  const path = absolutePath(to)
  const prefix = path === '/' ? path : path + '/'
  const previous = absolutePath(from)
  const name = previous.startsWith(prefix) ? previous.slice(prefix.length).split('/')[0] : undefined
  return name ? childOf(to, name).path : ''
}

export function directoryNotice({ action, error, target }: DirectoryFailure) {
  if (action === 'refresh' && (error === 'connection' || error === 'unavailable')) {
    return { message: 'common.refreshFailed' }
  }
  if (error === 'permissionDenied') {
    if (action === 'up') return { message: 'files.deniedParent' }
    if (action === 'navigate') {
      return { message: 'files.deniedFolder', name: displayPath(absolutePath(target).split('/').pop() || '/') }
    }
  }
  return { message: 'files.error.' + error }
}
