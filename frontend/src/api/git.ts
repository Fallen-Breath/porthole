export interface Head {
  branch?: string
  commit?: string
}

export interface Repository extends Head {
  path: string
  root: string
  access: 'trusted' | 'untrusted' | 'unavailable'
  required?: TrustPath[]
}

export type TrustScope = 'self' | 'children' | 'subtree'

export interface TrustedDirectory {
  path: string
  scope: TrustScope
}

interface DiscoverRequest {
  root: string
  folders: string[]
  worktree?: string
}

export interface Discovery {
  root: string
  directories: TrustedDirectory[]
  repositories: Repository[]
  parent?: Repository
  incomplete: boolean
}

interface AccessRequest {
  paths: string[]
}

interface AccessResponse {
  directories: TrustedDirectory[]
  repositories: Repository[]
}

export interface TrustStatus {
  directories: TrustedDirectory[]
  repository?: Repository
}

export interface TrustPath {
  path: string
  role: 'directory' | 'worktree' | 'git' | 'sharedGit' | 'worktreeGit'
}

interface TrustPathRequest {
  action: 'preview' | 'remove'
  path: string
}

interface TrustGrantRequest {
  action: 'addDirectory' | 'addRepository'
  path: string
  scope: TrustScope
  parent: boolean
  confirmed: TrustPath[]
}

export type TrustRequest = TrustPathRequest | TrustGrantRequest

type TrustPreview = { preview: TrustPath[]; changed: boolean }
type TrustResult = TrustPreview | TrustStatus

interface SafeDirectoryRequest {
  path: string
  root: string
}

type Failure = 'unauthenticated' | 'connection' | 'unavailable'

async function request<T>(
  endpoint: string,
  signal: AbortSignal,
  parse: (response: Response) => Promise<T>,
  body?: object,
): Promise<T | Failure> {
  try {
    const response = await fetch('/api/git/' + endpoint, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json', 'X-Porthole-Request': '1' } : {},
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    })
    if (response.status === 401) return 'unauthenticated'
    return await parse(response)
  } catch (error) {
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}

export function discover(root: string, folders: string[], signal: AbortSignal, worktree?: string) {
  return request<Discovery | 'unavailable'>('discover', signal, async response => {
    if (!response.ok) return 'unavailable'
    const result: Discovery = await response.json()
    return Array.isArray(result?.repositories) && Array.isArray(result.directories) ? result : 'unavailable'
  }, { root, folders, worktree } satisfies DiscoverRequest)
}

export function checkTrust(paths: string[], signal: AbortSignal) {
  return request<AccessResponse | 'unavailable'>('access', signal, async response => {
    if (!response.ok) return 'unavailable'
    const status: AccessResponse = await response.json()
    return Array.isArray(status?.repositories) && Array.isArray(status.directories) ? status : 'unavailable'
  }, { paths } satisfies AccessRequest)
}

export function changeTrust(change: TrustRequest, signal: AbortSignal) {
  return request<TrustResult | 'invalid' | 'unavailable'>('trust', signal, async response => {
    if (response.status === 422) return 'invalid'
    if (!response.ok && response.status !== 409) return 'unavailable'
    if (change.action === 'preview' || response.status === 409) {
      const result: TrustPath[] = await response.json()
      return Array.isArray(result) && result.length ? { preview: result, changed: response.status === 409 } : 'unavailable'
    }
    const result: TrustStatus = await response.json()
    return Array.isArray(result?.directories) ? result : 'unavailable'
  }, change)
}

export type ChangeKind = 'A' | 'M' | 'D' | 'R' | 'C' | 'T'

interface Submodule {
  head?: string
  index?: string
  checkout: 'unchecked' | 'absent' | 'unavailable'
}

export interface Change {
  path: string
  original?: string
  staged?: ChangeKind
  unstaged?: ChangeKind
  untracked?: boolean
  conflict?: [string, string, string]
  submodule?: Submodule
}

type StatusHead = { head: Head }
type StatusChanges = { changes: Change[] }
type StatusEnd = {
  end: 'complete' | 'incomplete' | 'readFailed' | 'changed' | 'untrusted' | 'timeout'
  elapsedMs?: number
}
type StatusBatch = StatusHead | StatusChanges | StatusEnd

async function readError(response: Response) {
  if (response.status === 401) return 'unauthenticated'
  if (response.status === 409) return 'changed'
  const type = response.headers.get('Content-Type')
  if (response.status === 403 && !type) return 'untrusted'
  if (!type?.startsWith('application/json')) return 'unavailable'
  const reason: unknown = await response.json()
  switch (reason) {
    case 'ownership':
    case 'gitMissing':
    case 'gitVersion':
    case 'busy':
    case 'timeout':
    case 'unsupported':
      return reason
    default:
      return 'readFailed'
  }
}

export type GitReadError = Awaited<ReturnType<typeof readError>> | 'connection' | 'gone'
export type DiffScope = 'all' | 'staged' | 'unstaged' | 'untracked'

export interface DiffSide {
  source: 'head' | 'index' | 'worktree' | 'empty'
  path: string
  // Also present for an index entry that matches the file at HEAD.
  commit?: string
  mode?: string
  id?: string
  lines: number
}

interface Hunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  // A space, minus or plus followed by one original line, including its line ending.
  lines: string[]
}

interface Patch {
  added: number
  deleted: number
  hunks: Hunk[]
}

export interface Comparison extends Patch {
  version?: string
  ignoreWhitespace?: boolean
  whitespaceOnly?: boolean
  old: DiffSide
  new: DiffSide
  kind: 'text' | 'unchanged' | 'binary' | 'encoding' | 'submodule' | 'tooLarge'
}

type DiffReadOptions = { contextBase?: string; knownVersion?: string; checkOnly?: false }
type DiffCheckOptions = { knownVersion: string; checkOnly: true; contextBase?: never; worktreeContext?: boolean }
type DiffOptions = (DiffReadOptions | DiffCheckOptions) & { ignoreWhitespace?: boolean }

interface DiffResponse extends Comparison {
  context?: string
  elapsedMs: number
}

interface DiffCheckResponse {
  same: boolean
  // On a normal same-version read, absence clears an index entry's commit.
  oldCommit?: string
  context?: string
  elapsedMs: number
}

interface DiffGoneResponse {
  elapsedMs: number
}

export async function readDiff(
  { path, root }: Pick<Repository, 'path' | 'root'>, scope: DiffScope, file: string,
  signal: AbortSignal, options: DiffOptions = {},
  priority: RequestPriority = 'auto',
) {
  try {
    // Like file reads, a large patch may keep downloading beyond the metadata timeout.
    const { contextBase, knownVersion, checkOnly } = options
    const params = new URLSearchParams({ path, root, scope, file })
    if (options.ignoreWhitespace) params.set('ignoreWhitespace', '1')
    if (contextBase) params.set('contextBase', contextBase)
    if (knownVersion) params.set('knownVersion', knownVersion)
    if (checkOnly) params.set('checkOnly', '1')
    if (checkOnly && options.worktreeContext) params.set('worktreeContext', '1')
    const response = await fetch('/api/git/diff?' + params, {
      cache: 'no-store', redirect: 'manual', signal, priority,
    })
    if (response.status === 410) {
      const { elapsedMs }: DiffGoneResponse = await response.json()
      return { gone: true, elapsedMs }
    }
    if (!response.ok) return await readError(response)
    const result: DiffResponse | DiffCheckResponse = await response.json()
    if ('same' in result) {
      return knownVersion && (result.same === true || checkOnly && result.same === false) ? result : 'unavailable'
    }
    const { context, elapsedMs, ...content } = result
    return !checkOnly && content.old && content.new && Array.isArray(content.hunks)
      ? { content, context, elapsedMs } : 'unavailable'
  } catch (error) {
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}

interface IndexResponse {
  id: string
  elapsedMs: number
}

export async function readIndex(
  { path, root }: Pick<Repository, 'path' | 'root'>, file: string,
  signal: AbortSignal, priority: RequestPriority = 'auto',
) {
  try {
    const response = await fetch('/api/git/index?' + new URLSearchParams({ path, root, file }), {
      cache: 'no-store', redirect: 'manual', signal, priority,
    })
    if (!response.ok) return await readError(response)
    const result: IndexResponse = await response.json()
    return typeof result.id === 'string' ? result : 'unavailable'
  } catch (error) {
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  }
}

// Originals and unchanged lines of a patch must come from the exact Git object.
export async function readBlob(
  { path, root }: Pick<Repository, 'path' | 'root'>, id: string,
  signal: AbortSignal, priority: RequestPriority = 'auto',
) {
  try {
    const response = await fetch('/api/git/blob?' + new URLSearchParams({ path, root, id }), {
      cache: 'no-store', redirect: 'manual', signal, priority,
    })
    if (!response.ok) return await readError(response)
    if (!response.headers.get('Content-Type')?.startsWith('text/plain')) return 'unavailable'
    const bytes = await response.arrayBuffer()
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
    return { text, size: bytes.byteLength }
  } catch {
    return 'connection'
  }
}

export async function readStatus(
  { path, root }: Repository,
  signal: AbortSignal,
  receive: (batch: StatusHead | StatusChanges) => void,
  priority: RequestPriority,
): Promise<StatusEnd | Awaited<ReturnType<typeof readError>> | 'connection'> {
  const idle = new AbortController()
  let timer: number | undefined
  function progress() {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => idle.abort(), 15_000)
  }
  progress()
  try {
    const response = await fetch('/api/git/status?' + new URLSearchParams({ path, root }), {
      cache: 'no-store', redirect: 'manual', priority, signal: AbortSignal.any([signal, idle.signal]),
    })
    if (!response.ok) return await readError(response)
    const type = response.headers.get('Content-Type')
    if (!response.body || !type?.startsWith('application/x-ndjson')) return 'unavailable'
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let pending = ''
    let started = false
    let end: StatusEnd | undefined
    for (;;) {
      const { value, done } = await reader.read()
      // A disconnected response must never make an empty list look clean.
      if (done) return end ?? 'connection'
      progress()
      const lines = (pending + value).split('\n')
      pending = lines.pop()!
      for (const line of lines) {
        const batch: StatusBatch = JSON.parse(line)
        if (end) return 'unavailable'
        if ('head' in batch && !started) started = true
        else if (started && 'end' in batch) {
          end = batch
          continue
        } else if (!started || !('changes' in batch) || !Array.isArray(batch.changes)) return 'unavailable'
        receive(batch)
      }
    }
  } catch (error) {
    return error instanceof SyntaxError ? 'unavailable' : 'connection'
  } finally {
    window.clearTimeout(timer)
    idle.abort()
  }
}

export function addSafeDirectory({ path, root }: Repository, signal: AbortSignal) {
  return request<'ok' | 'changed' | 'untrusted' | 'wildcard' | 'configFailed' | 'configUnknown'>('safe-directory', signal, async response => {
    if (response.status === 204) return 'ok'
    if (response.status === 403) return 'untrusted'
    if (response.status === 409) return 'changed'
    if (response.status === 422) return 'wildcard'
    if (response.status === 504) return 'configUnknown'
    return 'configFailed'
  }, { path, root } satisfies SafeDirectoryRequest)
}
