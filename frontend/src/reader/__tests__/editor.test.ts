/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorSelection, EditorState, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import { jumpTo, jumpToMatch, mapReadingPosition, sourceDocument } from '../editor.ts'

test('an insertion above and a comment after the selection preserve the reading line and selected text', () => {
  const before = 'func read() {\n  return value\n}'
  const after = sourceDocument('package main\n\nfunc read() {\n  return value // cached\n}')
  const start = before.indexOf('value')
  const mapped = mapReadingPosition(before, after.doc, {
    center: start, selection: EditorSelection.single(start, start + 'value'.length), scrollLeft: 0,
  })
  assert.ok(mapped)
  const updated = mapped.changes.apply(sourceDocument(before).doc)
  assert.equal(updated.toString(), after.text)
  assert.equal(updated.lineAt(mapped.center).text, '  return value // cached')
  const { from, to } = mapped.selection.main
  assert.equal(updated.sliceString(from, to), 'value')
})

function editor(text: string) {
  const source = sourceDocument(text)
  let state = EditorState.create({ doc: source.doc })
  const view = {
    get state() { return state },
    dispatch(spec: TransactionSpec) {
      state = state.update(spec).state
    },
  } as EditorView
  return { source, view }
}

test('jump and cursor position use one-based code point columns', () => {
  const { source, view } = editor('\uFEFF甲😀X\r\n\te\u0301Y\n')
  assert.deepEqual(source.cursorPosition(view.state), [1, 1, 0])
  assert.ok(jumpTo(view, 1, 3))
  assert.equal(view.state.sliceDoc(0, view.state.selection.main.head), '甲😀')
  assert.deepEqual(source.cursorPosition(view.state), [1, 3, 0])

  assert.ok(jumpTo(view, 2, 4))
  assert.equal(view.state.sliceDoc(view.state.selection.main.head), 'Y\n')
  assert.deepEqual(source.cursorPosition(view.state), [2, 4, 0])

  assert.ok(jumpTo(view, 3, 1))
  assert.equal(view.state.selection.main.head, source.doc.length)
  assert.deepEqual(source.cursorPosition(view.state), [3, 1, 0])

  assert.equal(jumpTo(view, 0, 1), false)
  assert.equal(jumpTo(view, 4, 1), false)
  assert.equal(jumpTo(view, 1, 0), false)
  assert.equal(jumpTo(view, 1, 5), false)
})

test('a search match selects code points with the cursor at the start', () => {
  const { source, view } = editor('first\r\n甲😀Foo𠮷1 and more')
  jumpToMatch(view, 2, 3, 5)
  assert.equal(source.copyText(view.state), 'Foo𠮷1')
  assert.deepEqual(source.cursorPosition(view.state), [2, 3, 5])

  jumpToMatch(view, 2, 8, 0)
  assert.deepEqual(source.cursorPosition(view.state), [2, 8, 0])
})

test('a search match respects the current line and file boundaries after edits', () => {
  const { source, view } = editor('prefix fo\nlast')
  jumpToMatch(view, 1, 8, 5)
  assert.equal(source.copyText(view.state), 'fo')
  assert.deepEqual(source.cursorPosition(view.state), [1, 8, 2])

  jumpToMatch(view, 1, 15, 5)
  assert.deepEqual(source.cursorPosition(view.state), [1, 10, 0])

  jumpToMatch(view, 3, 1, 5)
  assert.deepEqual(source.cursorPosition(view.state), [2, 5, 0])
})

test('selection direction changes the cursor but preserves the original text and count', () => {
  const source = sourceDocument('\uFEFF甲😀X\r\n\t乙\n猫🐱Z')
  const { doc } = source
  const start = '甲'.length
  const end = doc.line(3).from + '猫🐱'.length
  const forward = EditorState.create({ doc, selection: { anchor: start, head: end } })
  const backward = EditorState.create({ doc, selection: { anchor: end, head: start } })

  assert.deepEqual(source.cursorPosition(forward), [3, 3, 9])
  assert.deepEqual(source.cursorPosition(backward), [1, 2, 9])
  assert.equal(source.copyText(forward), '😀X\r\n\t乙\n猫🐱')
  assert.equal(source.copyText(backward), '😀X\r\n\t乙\n猫🐱')
})

test('copying selected whole lines preserves each line ending and omits the leading BOM', () => {
  const source = sourceDocument('\uFEFF甲\r\n乙\n丙')
  const { doc } = source
  function copy(anchor: number, head: number) {
    return source.copyText(EditorState.create({ doc, selection: { anchor, head } }))
  }

  assert.equal(copy(0, doc.line(2).from), '甲\r\n')
  assert.equal(copy(doc.line(2).from, doc.line(3).from), '乙\n')
  assert.equal(copy(doc.line(3).from, doc.length), '丙')
})
