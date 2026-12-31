import test from 'node:test'
import assert from 'node:assert/strict'
import { FlowWindow } from '../flow.ts'
import { sendChunks } from '../sender.ts'
import type { ChunkChannel } from '../sender.ts'
import { CHUNK_SIZE, HEADER_BYTES, decodeChunk, makeFileMeta } from '../protocol.ts'

class FakeChannel implements ChunkChannel {
  readyState = 'open'
  bufferedAmount = 0
  sent: ArrayBuffer[] = []
  private listeners = new Map<string, Set<() => void>>()

  send(data: ArrayBuffer) {
    if (this.readyState !== 'open') throw new Error('channel is not open')
    this.sent.push(data)
    this.bufferedAmount += data.byteLength
  }
  addEventListener(type: string, fn: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(fn)
  }
  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn)
  }
  listenerCount() {
    let n = 0
    this.listeners.forEach((set) => (n += set.size))
    return n
  }
  drain() {
    this.bufferedAmount = 0
    this.emit('bufferedamountlow')
  }
  close() {
    this.readyState = 'closed'
    this.emit('close')
  }
  private emit(type: string) {
    ;[...(this.listeners.get(type) ?? [])].forEach((fn) => fn())
  }
}

function setup(size: number) {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i++) bytes[i] = (i * 7 + (i >>> 9)) & 0xff
  const meta = makeFileMeta({ name: 'f.bin', size, type: '', lastModified: 1 })
  return { bytes, meta, source: new Blob([bytes]), channel: new FakeChannel() }
}

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForSent(channel: FakeChannel, count: number) {
  const deadline = Date.now() + 2000
  while (channel.sent.length < count && Date.now() < deadline) await settle(2)
  await settle()
}

test('sends every chunk from start index', async () => {
  const { bytes, meta, source, channel } = setup(CHUNK_SIZE * 3 + 5)
  const result = await sendChunks({
    source, meta, channel, stream: 9, start: 1,
    isCancelled: () => false, highWater: Infinity,
  })
  assert.equal(result, 'done')
  const frames = channel.sent.map((f) => decodeChunk(f)!)
  assert.deepEqual(frames.map((f) => f.index), [1, 2, 3])
  assert.ok(frames.every((f) => f.stream === 9))
  assert.equal(frames[2].payload.byteLength, 5)
  assert.deepEqual(
    Buffer.concat(frames.map((f) => Buffer.from(f.payload))),
    Buffer.from(bytes.subarray(CHUNK_SIZE))
  )
})

test('waits when bufferedAmount is above high water and resumes on bufferedamountlow', async () => {
  const { meta, source, channel } = setup(CHUNK_SIZE * 5)
  const frame = CHUNK_SIZE + HEADER_BYTES
  const pending = sendChunks({
    source, meta, channel, stream: 1, start: 0,
    isCancelled: () => false, highWater: frame + 1,
  })

  await waitForSent(channel, 2)
  assert.equal(channel.sent.length, 2, 'stops once the buffer is above high water')

  channel.drain()
  await waitForSent(channel, 4)
  assert.equal(channel.sent.length, 4)

  channel.drain()
  assert.equal(await pending, 'done')
  assert.equal(channel.sent.length, 5)
  assert.equal(channel.listenerCount(), 0, 'no listeners left behind')
})

test('returns closed when channel closes mid-send', async () => {
  const { meta, source, channel } = setup(CHUNK_SIZE * 5)
  const pending = sendChunks({
    source, meta, channel, stream: 1, start: 0,
    isCancelled: () => false, highWater: 1,
  })
  await waitForSent(channel, 1)
  channel.close()
  assert.equal(await pending, 'closed')
  assert.equal(channel.sent.length, 1)
  assert.equal(channel.listenerCount(), 0)
})

test('returns closed when the channel is not open at the start', async () => {
  const { meta, source, channel } = setup(CHUNK_SIZE)
  channel.readyState = 'closing'
  const result = await sendChunks({
    source, meta, channel, stream: 1, start: 0, isCancelled: () => false,
  })
  assert.equal(result, 'closed')
  assert.equal(channel.sent.length, 0)
})

test('returns cancelled', async () => {
  const { meta, source, channel } = setup(CHUNK_SIZE * 5)
  let cancelled = false
  const pending = sendChunks({
    source, meta, channel, stream: 1, start: 0,
    isCancelled: () => cancelled, highWater: 1,
  })
  await waitForSent(channel, 1)
  cancelled = true
  channel.drain()
  assert.equal(await pending, 'cancelled')
  assert.equal(channel.sent.length, 1)
})

test('zero-byte file returns done with no frames', async () => {
  const { meta, source, channel } = setup(0)
  const result = await sendChunks({
    source, meta, channel, stream: 1, start: 0, isCancelled: () => false,
  })
  assert.equal(result, 'done')
  assert.equal(channel.sent.length, 0)
})

test('returns read-error when the source cannot be read', async () => {
  const { meta, channel } = setup(CHUNK_SIZE * 2)
  const source = {
    size: meta.size,
    slice: () => ({ arrayBuffer: () => Promise.reject(new Error('NotReadableError')) }),
  }
  const result = await sendChunks({
    source, meta, channel, stream: 1, start: 0, isCancelled: () => false,
  })
  assert.equal(result, 'read-error')
  assert.equal(channel.sent.length, 0)
})

test('returns read-error when the source is shorter than announced', async () => {
  const { meta, channel } = setup(CHUNK_SIZE * 2)
  const source = new Blob([new Uint8Array(CHUNK_SIZE + 10)])
  const result = await sendChunks({
    source, meta, channel, stream: 1, start: 0, isCancelled: () => false,
  })
  assert.equal(result, 'read-error')
})

test('never runs further ahead of the acks than the flow window allows', async () => {
  const { meta, source, channel } = setup(CHUNK_SIZE * 6)
  const flow = new FlowWindow(0, { initial: CHUNK_SIZE * 2, step: 0, max: CHUNK_SIZE * 2 })
  const pending = sendChunks({
    source, meta, channel, stream: 1, start: 0,
    isCancelled: () => false, highWater: Infinity, flow,
  })

  await waitForSent(channel, 2)
  assert.equal(channel.sent.length, 2, 'window of two chunks is full')

  flow.ack(CHUNK_SIZE)
  await waitForSent(channel, 3)
  assert.equal(channel.sent.length, 3, 'one ack frees one chunk')

  flow.ack(CHUNK_SIZE * 6)
  assert.equal(await pending, 'done')
  assert.equal(channel.sent.length, 6)
})

test('stops waiting for acks when the flow window is closed', async () => {
  const { meta, source, channel } = setup(CHUNK_SIZE * 6)
  const flow = new FlowWindow(0, { initial: CHUNK_SIZE, step: 0, max: CHUNK_SIZE })
  let cancelled = false
  const pending = sendChunks({
    source, meta, channel, stream: 1, start: 0,
    isCancelled: () => cancelled, highWater: Infinity, flow,
  })
  await waitForSent(channel, 1)
  cancelled = true
  flow.close()
  assert.equal(await pending, 'cancelled')
  assert.equal(channel.sent.length, 1)
})
