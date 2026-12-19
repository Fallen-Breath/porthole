export interface Head {
  branch?: string
  commit?: string
}

export interface Repository extends Head {
  path: string
  root: string
  access: 'trusted' | 'untrusted' | 'unavailable'
}

export interface Discovery {
  directories: string[]
  repositories: Repository[]
  parent?: Repository
  incomplete: boolean
}

export interface TrustStatus {
  directories: string[]
  repository?: Repository
}

export interface TrustTarget {
  path: string
  scope: 'directory' | 'worktree' | 'parent'
}

export interface TrustPath {
  path: string
  role: TrustTarget['scope'] | 'git' | 'sharedGit' | 'worktreeGit'
}

type TrustChange =
  | (TrustTarget & { action: 'preview' })
  | (TrustTarget & { action: 'add'; confirmed: TrustPath[] })
  | { action: 'remove'; path: string }

type TrustResult = { preview: TrustPath[]; changed: boolean } | { directories: string[] }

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

export function discover(root: string, folders: string[], signal: AbortSignal) {
  return request<Discovery | 'unavailable'>('discover', signal, async response => {
    if (!response.ok) return 'unavailable'
    const result: Discovery = await response.json()
    return Array.isArray(result?.repositories) && Array.isArray(result.directories) ? result : 'unavailable'
  }, { root, folders })
}

export function checkTrust(path: string | undefined, signal: AbortSignal) {
  const endpoint = path ? 'trust?' + new URLSearchParams({ path }) : 'trust'
  return request<TrustStatus | 'unavailable'>(endpoint, signal, async response => {
    if (!response.ok) return 'unavailable'
    const status: TrustStatus = await response.json()
    return Array.isArray(status?.directories) ? status : 'unavailable'
  })
}

export function changeTrust(change: TrustChange, signal: AbortSignal) {
  return request<TrustResult | 'invalid' | 'unavailable'>('trust', signal, async response => {
    if (response.status === 422) return 'invalid'
    if (!response.ok && response.status !== 409) return 'unavailable'
    const paths = await response.json()
    if (!Array.isArray(paths)) return 'unavailable'
    return change.action === 'preview' || response.status === 409
      ? { preview: paths, changed: response.status === 409 }
      : { directories: paths }
  }, change)
}

export type HeadFailure = 'ownership' | 'gitMissing' | 'readFailed' | 'changed' | 'untrusted'

export function readHead({ path, root }: Repository, signal: AbortSignal) {
  return request<Head | HeadFailure>('head?' + new URLSearchParams({ path, root }), signal, async response => {
    if (response.status === 409) return 'changed'
    if (response.status === 403 && !response.headers.get('Content-Type')) return 'untrusted'
    const result = await response.json()
    if (!response.ok) return result === 'ownership' || result === 'gitMissing' ? result : 'readFailed'
    return result?.branch || result?.commit ? result : 'readFailed'
  })
}

export function addSafeDirectory({ path, root }: Repository, signal: AbortSignal) {
  return request<'ok' | 'changed' | 'untrusted' | 'wildcard' | 'configFailed'>('safe-directory', signal, async response => {
    if (response.status === 204) return 'ok'
    if (response.status === 403) return 'untrusted'
    if (response.status === 409) return 'changed'
    if (response.status === 422) return 'wildcard'
    return 'configFailed'
  }, { path, root })
}
