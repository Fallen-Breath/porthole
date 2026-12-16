export interface LoginRequest {
  password: string
}

export interface AuthStatus {
  state: 'disabled' | 'authenticated' | 'unauthenticated'
}

type Failure = 'connection' | 'unavailable'

export function parseAuthState(value: unknown): AuthStatus['state'] | undefined {
  if (value === 'disabled' || value === 'authenticated' || value === 'unauthenticated') return value
}

async function request(operation: 'status' | 'login' | 'logout', signal: AbortSignal, body?: LoginRequest) {
  const write = operation !== 'status'
  try {
    return await fetch(`/api/auth/${operation}`, {
      method: write ? 'POST' : 'GET',
      headers: write ? { 'Content-Type': 'application/json', 'X-Porthole-Request': '1' } : {},
      body: JSON.stringify(body),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    })
  } catch {
    return null
  }
}

export async function readStatus(signal: AbortSignal): Promise<AuthStatus['state'] | Failure> {
  let error: Failure = 'connection'
  for (const delay of [0, 500, 1500]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    if (signal.aborted) break
    const response = await request('status', signal)
    if (!response) {
      error = 'connection'
      continue
    }
    if (!response.ok) {
      if (response.status < 500) return 'unavailable'
      error = 'unavailable'
      continue
    }
    try {
      const status: AuthStatus = await response.json()
      return parseAuthState(status?.state) ?? 'unavailable'
    } catch (cause) {
      if (cause instanceof SyntaxError) return 'unavailable'
      error = 'connection'
    }
  }
  return error
}

export async function submitAuth(operation: 'login' | 'logout', signal: AbortSignal, body?: LoginRequest) {
  const response = await request(operation, signal, body)
  if (!response) return 'connection'
  if (operation === 'login' && response.status === 401) return 'incorrect'
  return response.status === 204 ? 'ok' : 'unavailable'
}
