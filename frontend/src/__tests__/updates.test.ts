/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { nextTick, ref } from 'vue'

import { monitorUpdates, recheckTargets, watchTarget } from '../updates.ts'

const file = { kind: 'file', root: '/work', path: 'a' } as const

function monitor(t: TestContext) {
  const original = globalThis.WebSocket
  let socket: Socket
  class Socket {
    readyState: number = original.CONNECTING
    paths: string[] = []
    onopen?: () => void
    onmessage?: (event: { data: string }) => void

    constructor() { socket = this }
    close() {}
    send(data: string) {
      const message = JSON.parse(data)
      if (message.type === 'subscribe') this.paths = message.targets.map((target: { path: string }) => target.path)
    }
    receive(message: object) {
      this.onmessage!({ data: JSON.stringify(message) })
    }
  }

  const transport = Object.assign(Socket, { OPEN: original.OPEN })
  Object.assign(globalThis, { WebSocket: transport, window: globalThis })
  const enabled = ref(true)
  const stop = monitorUpdates(enabled)
  t.after(() => {
    stop()
    globalThis.WebSocket = original
    Reflect.deleteProperty(globalThis, 'window')
  })
  async function open() {
    await nextTick()
    socket.readyState = original.OPEN
    socket.onopen!()
    return socket
  }
  return { enabled, open }
}

test('shared file notifications coalesce during a read and cancel independently', async t => {
  const { open } = monitor(t)
  function observe() {
    const first = Promise.withResolvers<void>()
    const events: string[] = []
    const signals: AbortSignal[] = []
    const cancel = watchTarget({ ...file }, (event, signal) => {
      events.push(event.type)
      signals.push(signal)
      return first.promise
    })
    t.after(cancel)
    return { events, signals, cancel, finish: first.resolve }
  }

  const left = observe()
  const socket = await open()
  socket.receive({ type: 'ready' })
  await setImmediate()
  const right = observe()
  await setImmediate()
  assert.deepEqual(right.events, ['ready'])

  const change = { type: 'changed', indices: [socket.paths.indexOf(file.path)] }
  socket.receive(change)
  socket.receive(change)
  recheckTargets()
  await setImmediate()
  assert.deepEqual(left.events, ['ready'])
  right.cancel()
  assert.equal(right.signals[0]!.aborted, true)
  assert.equal(left.signals[0]!.aborted, false)
  left.finish()
  right.finish()
  await setImmediate()
  assert.deepEqual(left.events, ['ready', 'changed'])

  socket.receive(change)
  await setImmediate()
  assert.deepEqual(left.events, ['ready', 'changed', 'changed'])
  assert.deepEqual(right.events, ['ready'])
})

test('changes reach the right file on both sides of a subscription update', async t => {
  const { open } = monitor(t)
  const changes: string[] = []
  const stops = new Map<string, () => void>()
  for (const path of ['a', 'b', 'c']) {
    const stop = watchTarget({ ...file, path }, async event => {
      if (event.type === 'changed') changes.push(path)
    })
    stops.set(path, stop)
    t.after(stop)
  }
  const socket = await open()
  const before = socket.paths
  assert.deepEqual([...before].sort(), ['a', 'b', 'c'])
  const kept = before.at(-1)!
  socket.receive({ type: 'ready' })
  stops.get(before[0]!)!()
  await nextTick()
  assert.deepEqual([...socket.paths].sort(), before.slice(1).sort())
  socket.receive({ type: 'changed', indices: [before.indexOf(kept)] })
  await setImmediate()
  assert.deepEqual(changes, [kept])
  socket.receive({ type: 'ready' })
  socket.receive({ type: 'changed', indices: [socket.paths.indexOf(kept)] })
  await setImmediate()
  assert.deepEqual(changes, [kept, kept])
})

test('resubscribing checks for missed edits without waiting for another write', async t => {
  const { enabled, open } = monitor(t)
  const reads: { type: string; signal: AbortSignal }[] = []
  t.after(watchTarget(file, async ({ type }, signal) => {
    reads.push({ type, signal })
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  }))
  const first = await open()
  first.receive({ type: 'ready' })
  await setImmediate()
  enabled.value = false
  await nextTick()
  assert.equal(reads[0]?.signal.aborted, true)
  enabled.value = true
  const second = await open()
  assert.deepEqual(second.paths, [file.path])
  const prior = reads.length
  second.receive({ type: 'ready' })
  await setImmediate()
  assert.equal(reads[prior]?.type, 'ready')
  assert.equal(reads[prior]?.signal.aborted, false)
})
