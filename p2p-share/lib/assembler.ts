import { expectedChunkBytes } from './protocol.ts'
import type { FileMeta } from './protocol.ts'

/** Fold buffered chunks into a Blob part once this much has accumulated. */
const FOLD_BYTES = 16 * 1024 * 1024

export type AcceptResult = 'ok' | 'ignored' | 'resync' | 'complete'

/**
 * Collects the chunks of one file on the receiving side.
 *
 * Only the next expected chunk of the current stream is accepted, so the
 * file can never be assembled with a hole in it. Anything else is either
 * ignored (stale or duplicate) or reported as `resync`, which tells the
 * caller to start a new stream and ask again from `nextIndex`.
 */
export class ChunkAssembler {
  stream = 0
  private readonly meta: FileMeta
  private next = 0
  private received = 0
  private parts: Blob[] = []
  private pending: Uint8Array[] = []
  private pendingBytes = 0

  constructor(meta: FileMeta) {
    this.meta = meta
  }

  get nextIndex(): number {
    return this.next
  }

  get bytes(): number {
    return this.received
  }

  get complete(): boolean {
    return this.next === this.meta.totalChunks && this.received === this.meta.size
  }

  /** Start a new stream; frames from earlier streams are ignored from now on. */
  restart(): number {
    this.stream += 1
    return this.stream
  }

  accept(frame: { stream: number; index: number; payload: Uint8Array }): AcceptResult {
    if (frame.stream !== this.stream || this.complete || frame.index < this.next) {
      return 'ignored'
    }
    if (
      frame.index > this.next ||
      frame.payload.byteLength !== expectedChunkBytes(this.meta, frame.index)
    ) {
      return 'resync'
    }

    this.pending.push(frame.payload)
    this.pendingBytes += frame.payload.byteLength
    this.received += frame.payload.byteLength
    this.next += 1
    if (this.pendingBytes >= FOLD_BYTES) this.fold()

    return this.complete ? 'complete' : 'ok'
  }

  toBlob(): Blob {
    this.fold()
    return new Blob(this.parts, { type: this.meta.mime })
  }

  private fold() {
    if (this.pending.length === 0) return
    this.parts.push(new Blob(this.pending as BlobPart[]))
    this.pending = []
    this.pendingBytes = 0
  }
}
