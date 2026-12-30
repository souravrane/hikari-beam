import { HIGH_WATER, encodeChunk } from './protocol.ts'
import type { FileMeta } from './protocol.ts'
import type { FlowWindow } from './flow.ts'

/** The part of RTCDataChannel the send loop needs. */
export interface ChunkChannel {
  readyState: string
  bufferedAmount: number
  send(data: ArrayBuffer): void
  addEventListener(type: string, fn: () => void): void
  removeEventListener(type: string, fn: () => void): void
}

/** The part of File/Blob the send loop needs. */
export interface ChunkSource {
  size: number
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> }
}

export type SendResult = 'done' | 'cancelled' | 'closed' | 'read-error'

/** Chunks read from disk per read, to keep file I/O calls down. */
const CHUNKS_PER_READ = 16

const DRAIN_EVENTS = ['bufferedamountlow', 'close', 'closing', 'error']

/** Resolves when the channel's queue has drained or the channel is going away. */
function waitForDrain(channel: ChunkChannel): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      DRAIN_EVENTS.forEach((type) => channel.removeEventListener(type, finish))
      resolve()
    }
    DRAIN_EVENTS.forEach((type) => channel.addEventListener(type, finish))
  })
}

/**
 * Send chunks `start..end` of a file over a data channel.
 *
 * Pacing comes from the channel itself: when its queue is above the
 * high-water mark the loop waits for `bufferedamountlow`, and with a flow
 * window it also waits for the receiver's acknowledgements. There are no
 * timers, so a background tab sends as fast as a foreground one.
 *
 * `done` means every chunk was handed to the channel, not that the other
 * side has it. Delivery is confirmed by the receiver's `complete` message.
 */
export async function sendChunks(options: {
  source: ChunkSource
  meta: FileMeta
  channel: ChunkChannel
  stream: number
  start: number
  isCancelled(): boolean
  highWater?: number
  /** Caller must close() it when the transfer is cancelled or the channel goes away. */
  flow?: FlowWindow
}): Promise<SendResult> {
  const { source, meta, channel, stream, start, isCancelled, flow } = options
  const highWater = options.highWater ?? HIGH_WATER
  const { chunkSize, totalChunks, size } = meta

  let index = start
  while (index < totalChunks) {
    if (isCancelled()) return 'cancelled'
    if (channel.readyState !== 'open') return 'closed'

    const count = Math.min(CHUNKS_PER_READ, totalChunks - index)
    const from = index * chunkSize
    const to = Math.min(size, from + count * chunkSize)
    let block: Uint8Array
    try {
      block = new Uint8Array(await source.slice(from, to).arrayBuffer())
    } catch {
      return 'read-error'
    }
    if (block.byteLength !== to - from) return 'read-error'

    for (let offset = 0; offset < block.byteLength; offset += chunkSize, index++) {
      while (flow && !flow.closed && flow.room(from + offset) <= 0) await flow.wait()
      if (channel.bufferedAmount > highWater) await waitForDrain(channel)
      if (isCancelled()) return 'cancelled'
      if (channel.readyState !== 'open') return 'closed'

      const payload = block.subarray(offset, Math.min(offset + chunkSize, block.byteLength))
      try {
        channel.send(encodeChunk(stream, index, payload))
      } catch {
        return 'closed'
      }
    }
  }
  return 'done'
}
