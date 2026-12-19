import type { Change, Head } from '../api/git'

export interface WorkspaceStatus {
  head: Head
  files: Map<string, Change>
  staged: Change[]
  unstaged: Change[]
  untracked: Change[]
  untrackedFolders: Change[]
  conflicts: Change[]
  modules: Change[]
  incomplete: boolean
  updated?: number
}

export function newStatus(head: Head): WorkspaceStatus {
  return {
    head, files: new Map(), staged: [], unstaged: [], untracked: [], untrackedFolders: [], conflicts: [],
    modules: [], incomplete: false,
  }
}

export function addChanges(status: WorkspaceStatus, batch: Change[]) {
  for (const entry of batch) {
    // Git reports an untracked nested repository as a directory, not a file.
    if (entry.untracked && entry.path.endsWith('/')) {
      status.untrackedFolders.push(entry)
      continue
    }
    if (entry.conflict) status.conflicts.push(entry)
    else if (entry.staged) status.staged.push(entry)
    else if (entry.unstaged) status.unstaged.push(entry)
    else if (entry.untracked) status.untracked.push(entry)
    else {
      status.modules.push(entry)
      continue
    }

    // Each group keeps its own path. A second rename moves the combined
    // entry to the final path; a new untracked file may reuse the old one.
    const from = entry.unstaged === 'R' && entry.original
    const previous = status.files.get(from || entry.path)
    if (from) status.files.delete(from)
    status.files.set(entry.path, previous
      ? { ...previous, ...entry, original: previous.original ?? entry.original }
      : entry)
  }
}

export function markFor(change?: Change) {
  if (!change) return
  if (change.conflict) return '!'
  if (change.untracked) return 'U'
  if (change.unstaged === 'D' || change.staged === 'D') return
  if (change.unstaged === 'R') return 'R'
  return change.staged || change.unstaged
}
