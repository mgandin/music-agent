import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseInline, parseMarkdown } from './markdown.ts'

test('reads bold, italics and links', () => {
  assert.deepEqual(parseInline('**Muse** - [Deezer](https://www.deezer.com/artist/705), *live*.'), [
    { type: 'bold', text: 'Muse' },
    { type: 'text', text: ' - ' },
    { type: 'link', text: 'Deezer', url: 'https://www.deezer.com/artist/705' },
    { type: 'text', text: ', ' },
    { type: 'italic', text: 'live' },
    { type: 'text', text: '.' },
  ])
  assert.deepEqual(parseInline('See https://example.org/a.'), [
    { type: 'text', text: 'See ' },
    { type: 'link', text: 'https://example.org/a', url: 'https://example.org/a' },
    { type: 'text', text: '.' },
  ])
})

test('never makes a link out of an unsafe address', () => {
  const parts = parseInline('[x](javascript:alert(1)) <img src=x onerror=alert(1)>')
  assert.ok(parts.every(({ type }) => type === 'text'))
})

test('groups lines into paragraphs and lists', () => {
  const blocks = parseMarkdown('Here:\n\n1. One\n2. Two\n\n* A\n- B\nBye')
  assert.deepEqual(
    blocks.map((block) => (block.type === 'list' ? [block.ordered, block.items.length] : block.type)),
    ['paragraph', [true, 2], [false, 2], 'paragraph'],
  )
})
