/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { languageMode } from '../syntax.ts'

test('a temporary language overrides only its path, then the most specific association wins', () => {
  const path = '/one/types.d.ts'
  const rules = new Map([
    ['types.d.ts', 'JSON'],
    ['*.ts', 'Python'],
    [path, 'Go'],
    ['*.d.ts', 'JavaScript'],
  ])
  const temporary = new Map([[path, 'Rust']])
  const mode = (file = path) => languageMode(file, '', rules, temporary)

  assert.equal(mode().language, 'Rust')
  temporary.set(path, 'Plain Text')
  assert.equal(mode().language, 'Plain Text')
  assert.equal(mode('/two/types.d.ts').language, 'JSON')
  temporary.clear()
  assert.equal(mode().language, 'Go')
  rules.delete(path)
  assert.equal(mode().language, 'JSON')
  rules.delete('types.d.ts')
  assert.equal(mode().language, 'JavaScript')
  rules.delete('*.d.ts')
  assert.equal(mode().language, 'Python')
  rules.clear()
  assert.equal(mode().language, 'TypeScript')
})

test('an extensionless file can use its shebang or fall back to plain text', () => {
  const mode = (firstLine: string) => languageMode('/work/tool', firstLine, new Map(), new Map())
  assert.equal(mode('#!/usr/bin/env python3').language, 'Python')
  assert.equal(mode('A short note.').language, 'Plain Text')
})
