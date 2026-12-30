import test from 'node:test'
import assert from 'node:assert/strict'
import { ChunkAssembler } from '../assembler.ts'
import { CHUNK_SIZE, makeFileMeta } from '../protocol.ts'

function source(size: number): Uint8Array {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >>> 8)) & 0xff
  return bytes
}

function setup(size: number) {
  const bytes = source(size)
  const meta = makeFileMeta({ name: 'f.bin', size, type: 'text/plain', lastModified: 1 })
  const assembler = new ChunkAssembler(meta)
  const chunk = (index: number) => bytes.subarray(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE)
  return { bytes, meta, assembler, chunk }
}

test('in-order chunks complete with exact bytes', async () => {
  const { bytes, meta, assembler, chunk } = setup(CHUNK_SIZE * 2 + 100)
  const stream = assembler.restart()
  assert.equal(assembler.accept({ stream, index: 0, payload: chunk(0) }), 'ok')
  assert.equal(assembler.accept({ stream, index: 1, payload: chunk(1) }), 'ok')
  assert.equal(assembler.complete, false)
  assert.equal(assembler.accept({ stream, index: 2, payload: chunk(2) }), 'complete')
  assert.equal(assembler.complete, true)
  assert.equal(assembler.bytes, meta.size)
  const blob = assembler.toBlob()
  assert.equal(blob.type, 'text/plain')
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes)
})

test('stale stream is ignored', () => {
  const { assembler, chunk } = setup(CHUNK_SIZE * 3)
  const old = assembler.restart()
  assert.equal(assembler.accept({ stream: old, index: 0, payload: chunk(0) }), 'ok')
  const current = assembler.restart()
  assert.equal(assembler.accept({ stream: old, index: 1, payload: chunk(1) }), 'ignored')
  assert.equal(assembler.nextIndex, 1)
  assert.equal(assembler.bytes, CHUNK_SIZE)
  assert.equal(assembler.accept({ stream: current, index: 1, payload: chunk(1) }), 'ok')
})

test('duplicate chunk is ignored', () => {
  const { assembler, chunk } = setup(CHUNK_SIZE * 3)
  const stream = assembler.restart()
  assembler.accept({ stream, index: 0, payload: chunk(0) })
  assert.equal(assembler.accept({ stream, index: 0, payload: chunk(0) }), 'ignored')
  assert.equal(assembler.bytes, CHUNK_SIZE)
})

test('gap asks for resync and keeps progress', () => {
  const { assembler, chunk } = setup(CHUNK_SIZE * 3)
  const stream = assembler.restart()
  assembler.accept({ stream, index: 0, payload: chunk(0) })
  assert.equal(assembler.accept({ stream, index: 2, payload: chunk(2) }), 'resync')
  assert.equal(assembler.nextIndex, 1)
  assert.equal(assembler.complete, false)
})

test('wrong-size chunk asks for resync', () => {
  const { assembler, chunk } = setup(CHUNK_SIZE * 2)
  const stream = assembler.restart()
  assert.equal(
    assembler.accept({ stream, index: 0, payload: chunk(0).subarray(0, 10) }),
    'resync'
  )
  assert.equal(assembler.nextIndex, 0)
  assert.equal(assembler.bytes, 0)
})

test('zero-byte file is complete at once', async () => {
  const { assembler } = setup(0)
  assert.equal(assembler.complete, true)
  assert.equal((await assembler.toBlob().arrayBuffer()).byteLength, 0)
})

test('chunks after completion are ignored', () => {
  const { assembler, chunk } = setup(10)
  const stream = assembler.restart()
  assert.equal(assembler.accept({ stream, index: 0, payload: chunk(0) }), 'complete')
  assert.equal(assembler.accept({ stream, index: 1, payload: chunk(0) }), 'ignored')
})

test('blob equals source for a 20 MiB input', async () => {
  const size = 20 * 1024 * 1024 + 123
  const { bytes, meta, assembler, chunk } = setup(size)
  const stream = assembler.restart()
  for (let i = 0; i < meta.totalChunks; i++) {
    // Copy, as each real frame arrives in its own buffer.
    assembler.accept({ stream, index: i, payload: chunk(i).slice() })
  }
  assert.equal(assembler.complete, true)
  const out = new Uint8Array(await assembler.toBlob().arrayBuffer())
  assert.equal(out.byteLength, size)
  assert.equal(Buffer.compare(Buffer.from(out.buffer), Buffer.from(bytes.buffer)), 0)
})
