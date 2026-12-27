/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'

import { searchContent, type ContentSearchBatch } from '../contentSearch.ts'

const encoder = new TextEncoder()

function batch(line: number): ContentSearchBatch {
  return {
    files: [{
      path: '😀.txt',
      lines: [{
        line, firstMatch: { column: 1, length: 3 }, matches: 1,
        preview: 'abc', previewColumn: 1, highlights: [{ start: 0, end: 3 }],
      }],
    }],
  }
}

function streamSearch(t: TestContext) {
  const abort = new AbortController()
  let stream: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(controller) { stream = controller },
  })
  Object.assign(globalThis, { window: globalThis })
  t.mock.method(globalThis, 'fetch', async () => new Response(body, {
    headers: { 'Content-Type': 'application/x-ndjson' },
  }))
  t.after(() => {
    stream.error(new Error('test finished'))
    Reflect.deleteProperty(globalThis, 'window')
  })

  const received: ContentSearchBatch[] = []
  const first = Promise.withResolvers<void>()
  const result = searchContent({ root: '/work', query: 'abc' }, abort.signal, value => {
    received.push(value)
    first.resolve()
  }).then(value => typeof value === 'string' ? value : value.end)
  function hits() {
    return received.flatMap(batch => batch.files.flatMap(file =>
      file.lines.map(hit => [file.path, hit.line, hit.preview])))
  }
  return { stream: stream!, hits, first: first.promise, result, abort }
}

test('a split UTF-8 search result is delivered before the stream ends', { timeout: 5000 }, async t => {
  const { stream, hits, first, result } = streamSearch(t)
  const bytes = encoder.encode(JSON.stringify(batch(1)) + '\n')
  const split = bytes.indexOf(0xf0) + 1
  stream.enqueue(bytes.slice(0, split))
  stream.enqueue(bytes.slice(split))
  await first
  assert.deepEqual(hits(), [['😀.txt', 1, 'abc']])

  stream.enqueue(encoder.encode(JSON.stringify(batch(2)) + '\n{"end":"complete"}\n'))
  stream.close()
  assert.equal(await result, 'complete')
  assert.deepEqual(hits(), [['😀.txt', 1, 'abc'], ['😀.txt', 2, 'abc']])
})

test('a result limit and a broken stream keep delivered hits and report different outcomes', async t => {
  for (const [name, ending, expected] of [
    ['limit', '{"end":"limit"}\n', 'limit'],
    ['missing end marker', '', 'connection'],
  ] as const) {
    await t.test(name, async t => {
      const { stream, hits, result } = streamSearch(t)
      stream.enqueue(encoder.encode(JSON.stringify(batch(1)) + '\n' + ending))
      stream.close()
      assert.equal(await result, expected)
      assert.deepEqual(hits(), [['😀.txt', 1, 'abc']])
    })
  }
})

test('cancelling a search discards later hits', { timeout: 5000 }, async t => {
  const { stream, hits, first, result, abort } = streamSearch(t)
  stream.enqueue(encoder.encode(JSON.stringify(batch(1)) + '\n'))
  await first
  // Cancel while the next read is queued. The caller ignores either outcome after cancellation.
  stream.enqueue(encoder.encode(JSON.stringify(batch(2)) + '\n{"end":"complete"}\n'))
  stream.close()
  abort.abort()
  await Promise.allSettled([result])
  assert.deepEqual(hits(), [['😀.txt', 1, 'abc']])
})
