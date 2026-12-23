import { reportConnectionFailure } from '../connection'

interface QueryResult {
  elapsedMs: number
  error?: string
}

// Each visible list or comparison waits for its own read to finish before scheduling the next.
export function pollGit(
  base: number, previous: (QueryResult & { updated?: number }) | undefined,
  read: (signal: AbortSignal) => Promise<QueryResult>,
) {
  const controller = new AbortController()
  let timer: number | undefined
  let retry = true

  function schedule({ elapsedMs, error }: QueryResult, since = Date.now()) {
    if (error && !['connection', 'unavailable', 'timeout', 'busy', 'readFailed'].includes(error)) return
    // After one retry, keep polling slowly until a complete response arrives.
    const minimum = error && !retry ? 60_000 : base
    const delay = Math.max(minimum, Math.min(20_000, elapsedMs * 50), elapsedMs * 2)
    retry = !error
    timer = window.setTimeout(check, Math.max(0, since + delay - Date.now()))
  }

  async function check() {
    const result = await read(controller.signal)
    if (controller.signal.aborted) return
    if (result.error === 'connection' || result.error === 'unavailable') reportConnectionFailure()
    schedule(result)
  }

  if (previous) schedule(previous, previous.updated)
  else void check()
  return () => {
    controller.abort()
    window.clearTimeout(timer)
  }
}
