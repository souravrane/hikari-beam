import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHUNK_SIZE,
  HEADER_BYTES,
  decodeChunk,
  encodeChunk,
  expectedChunkBytes,
  makeFileMeta,
  parseControl,
} from '../protocol.ts'

const file = (size: number, name = 'a.bin') => ({
  name,
  size,
  type: 'application/octet-stream',
  lastModified: 1700000000000,
})

test('frame round-trips', () => {
  const payload = new Uint8Array([1, 2, 3, 250])
  const frame = encodeChunk(7, 4000000000, payload)
  assert.equal(frame.byteLength, HEADER_BYTES + 4)
  const decoded = decodeChunk(frame)
  assert.ok(decoded)
  assert.equal(decoded.stream, 7)
  assert.equal(decoded.index, 4000000000)
  assert.deepEqual([...decoded.payload], [1, 2, 3, 250])
})

test('short frame decodes to null', () => {
  assert.equal(decodeChunk(new ArrayBuffer(HEADER_BYTES - 1)), null)
})

test('last chunk size for 1 byte over a boundary', () => {
  const meta = makeFileMeta(file(CHUNK_SIZE * 2 + 1))
  assert.equal(meta.totalChunks, 3)
  assert.equal(expectedChunkBytes(meta, 0), CHUNK_SIZE)
  assert.equal(expectedChunkBytes(meta, 2), 1)
})

test('exact multiple has full last chunk', () => {
  const meta = makeFileMeta(file(CHUNK_SIZE * 2))
  assert.equal(meta.totalChunks, 2)
  assert.equal(expectedChunkBytes(meta, 1), CHUNK_SIZE)
})

test('zero-byte file has zero chunks', () => {
  assert.equal(makeFileMeta(file(0)).totalChunks, 0)
})

test('same file gives same id, different file a different id', () => {
  assert.equal(makeFileMeta(file(10)).id, makeFileMeta(file(10)).id)
  assert.notEqual(makeFileMeta(file(10)).id, makeFileMeta(file(11)).id)
  assert.notEqual(makeFileMeta(file(10)).id, makeFileMeta(file(10, 'b.bin')).id)
})

test('meta carries name, size, mime and chunk size', () => {
  const meta = makeFileMeta({ name: 'x.png', size: 5, type: 'image/png', lastModified: 1 })
  assert.equal(meta.name, 'x.png')
  assert.equal(meta.size, 5)
  assert.equal(meta.mime, 'image/png')
  assert.equal(meta.chunkSize, CHUNK_SIZE)
})

test('parseControl accepts well-formed messages', () => {
  assert.deepEqual(parseControl('{"type":"cancel"}'), { type: 'cancel' })
  assert.deepEqual(parseControl('{"type":"file","file":null}'), { type: 'file', file: null })
  assert.deepEqual(
    parseControl('{"type":"request","fileId":"abc","stream":2,"start":5}'),
    { type: 'request', fileId: 'abc', stream: 2, start: 5 }
  )
})

test('parseControl rejects junk', () => {
  assert.equal(parseControl('not json'), null)
  assert.equal(parseControl('{"type":"launch"}'), null)
  assert.equal(parseControl('{"type":"request","fileId":"abc","stream":"2","start":5}'), null)
  assert.equal(parseControl('{"type":"request","fileId":"abc","stream":1,"start":-1}'), null)
  assert.equal(parseControl('{"type":"file","file":{"name":"x"}}'), null)
  assert.equal(parseControl('null'), null)
})
