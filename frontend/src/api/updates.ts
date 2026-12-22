import type { DirectoryRequest } from './directory'

export type UpdateTarget = { kind: 'trust' } | (Required<DirectoryRequest> & { kind: 'file' | 'directory' })

type Request = { type: 'subscribe'; targets: UpdateTarget[] } | { type: 'ping' }
type Reply = { type: 'ready'; errors?: { index: number; error: string }[] } | { type: 'changed'; indices: number[] }
type Message = Reply | { type: 'pong' }

export function connectUpdates(opened: () => void, receive: (message: Reply) => void, disconnected: () => void) {
  const socket = new WebSocket('/api/updates')
  let heartbeat: number | undefined
  let deadline = window.setTimeout(lost, 30_000)

  function send(request: Request) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(request))
  }

  function close() {
    window.clearInterval(heartbeat)
    window.clearTimeout(deadline)
    socket.onopen = socket.onmessage = socket.onclose = null
    socket.close()
  }

  function lost() {
    close()
    disconnected()
  }

  socket.onopen = () => {
    // Browser scripts cannot observe protocol Ping/Pong or a silent network loss.
    heartbeat = window.setInterval(() => send({ type: 'ping' }), 15_000)
    opened()
  }
  socket.onmessage = event => {
    const message: Message = JSON.parse(event.data)
    window.clearTimeout(deadline)
    deadline = window.setTimeout(lost, 35_000)
    if (message.type !== 'pong') receive(message)
  }
  socket.onclose = lost

  return {
    get open() { return socket.readyState === WebSocket.OPEN },
    subscribe: (targets: UpdateTarget[]) => send({ type: 'subscribe', targets }),
    close,
  }
}
