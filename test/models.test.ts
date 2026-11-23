import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assemble, parseConflicts } from '../src/conflict.ts'
import { parseDiff, splitRows, wordDiff } from '../src/diffmodel.ts'
import { highlight, languageFor } from '../src/highlight.ts'
import { splitPatch } from '../src/patch.ts'

test('parseConflicts reconhece blocos com e sem base e monta o resultado', () => {
  const file = 'topo\n<<<<<<< HEAD\nnosso\n||||||| base\noriginal\n=======\ndeles\n>>>>>>> tema\nmeio\n<<<<<<< HEAD\nA\n=======\nB\n>>>>>>> tema\nfim\n'
  const parts = parseConflicts(file)!
  assert.equal(parts.filter(part => part.kind === 'conflict').length, 2)
  const first = parts[1]
  assert.ok(first.kind === 'conflict')
  assert.equal(first.ours, 'nosso\n')
  assert.equal(first.base, 'original\n')
  assert.equal(first.theirs, 'deles\n')
  assert.equal(assemble(parts, ['theirs', 'ours-theirs']), 'topo\ndeles\nmeio\nA\nB\nfim\n')
  assert.equal(assemble(parts, ['base', null]).includes('<<<<<<< HEAD\nA\n=======\nB\n>>>>>>> tema\n'), true)
  assert.equal(assemble(parts, [null, null], ['livre\n', null]).startsWith('topo\nlivre\nmeio\n'), true)
  assert.equal(parseConflicts('sem conflito\n'), null)
  assert.equal(parseConflicts('<<<<<<< aberto\nsem fim\n'), null)
})

test('parseDiff numera linhas, separa arquivos e mantém o texto do trecho igual ao splitPatch', () => {
  const diff = 'Autor: X\n\nMensagem\n\ndiff --git a/a.txt b/a.txt\nindex 1..2 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n um\n-dois\n+DOIS\n três\n' +
    'diff --git a/img.png b/img.png\nBinary files a/img.png and b/img.png differ\n' +
    'diff --git a/velho.txt b/novo.txt\nsimilarity index 90%\nrename from velho.txt\nrename to novo.txt\n'
  const parsed = parseDiff(diff)
  assert.equal(parsed.preamble, 'Autor: X\n\nMensagem\n')
  assert.deepEqual(parsed.files.map(file => file.name), ['a.txt', 'img.png', 'novo.txt'])
  assert.equal(parsed.files[1].binary, true)
  assert.equal(parsed.files[2].oldName, 'velho.txt')
  const lines = parsed.files[0].hunks[0].lines
  assert.deepEqual(lines.map(line => [line.kind, line.old, line.new]), [['context', 1, 1], ['del', 2, null], ['add', null, 2], ['context', 3, 3]])
  const single = diff.slice(diff.indexOf('diff --git a/a.txt'), diff.indexOf('diff --git a/img'))
  assert.equal(parseDiff(single).files[0].hunks[0].raw, splitPatch(single)!.hunks[0])
  const rows = splitRows(lines)
  assert.equal(rows.length, 3)
  assert.equal(rows[1].left?.text, 'dois')
  assert.equal(rows[1].right?.text, 'DOIS')
})

test('wordDiff marca só as palavras alteradas', () => {
  const { left, right } = wordDiff('const valor = 10', 'const total = 10')
  assert.deepEqual(left.filter(piece => piece.changed).map(piece => piece.text), ['valor'])
  assert.deepEqual(right.filter(piece => piece.changed).map(piece => piece.text), ['total'])
})

test('highlight reconhece palavras-chave, textos, comentários e números', () => {
  assert.equal(languageFor('src/app.tsx'), 'js')
  assert.equal(languageFor('README'), null)
  const tokens = highlight('const nome = "GitTrama" // fim', 'js')
  assert.deepEqual(tokens.filter(token => token.kind !== 'plain').map(token => [token.kind, token.text]),
    [['keyword', 'const'], ['string', '"GitTrama"'], ['comment', '// fim']])
  assert.deepEqual(highlight('x = 42', 'py').find(token => token.kind === 'number')?.text, '42')
  assert.equal(highlight('<div class="a">', 'markup')[0].kind, 'tag')
})
