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
  streaming?: boolean
  updated?: number
}

export interface ChangeCount {
  count: number
  partial: boolean
}

export function newStatus(head: Head): WorkspaceStatus {
  return {
    head, files: new Map(), staged: [], unstaged: [], untracked: [], untrackedFolders: [], conflicts: [],
    modules: [], incomplete: true,
  }
}

function uncheckedModule(change: Change) {
  return change.submodule && change.submodule.checkout !== 'absent'
}

export function changeCount(status: WorkspaceStatus): ChangeCount {
  // A gitlink with its own change is in a change group, not in modules.
  const partial = status.incomplete || status.untrackedFolders.length > 0 ||
    status.modules.some(uncheckedModule) || status.staged.some(uncheckedModule) || status.conflicts.some(uncheckedModule)
  return { count: status.files.size, partial }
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
    // The destination already existed in HEAD. The final effect is a
    // replacement there, plus deletion of the source if HEAD had one.
    if (from && status.files.get(entry.path)?.staged === 'D') {
      if (previous?.staged === 'A') status.files.delete(from)
      else status.files.set(from, { ...previous, path: from, unstaged: 'D' })
      status.files.set(entry.path, { path: entry.path, unstaged: 'M' })
      continue
    }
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
