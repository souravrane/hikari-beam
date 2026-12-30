// Wire protocol shared by sender and receiver.
//
// Signaling (via the server):   SignalData
// Data channel, text frames:    ControlMessage (JSON)
// Data channel, binary frames:  [u32 stream][u32 index][payload], big-endian

export const CHUNK_SIZE = 64 * 1024
export const HEADER_BYTES = 8
/** Stop handing chunks to the channel above this much queued data. */
export const HIGH_WATER = 4 * 1024 * 1024
/** The channel fires `bufferedamountlow` when its queue falls to this. */
export const LOW_WATER = 1024 * 1024
/** Unconfirmed data the sender may have outstanding when a transfer starts. */
export const FLOW_INITIAL = 256 * 1024
/** How much that allowance grows with each acknowledgement. */
export const FLOW_STEP = 16 * 1024
/** Upper bound for the allowance. */
export const FLOW_MAX = 16 * 1024 * 1024

export interface FileMeta {
  id: string
  name: string
  size: number
  mime: string
  chunkSize: number
  totalChunks: number
}

export type ControlMessage =
  | { type: 'file'; file: FileMeta | null }
  | { type: 'request'; fileId: string; stream: number; start: number }
  | { type: 'ack'; stream: number; bytes: number }
  | { type: 'complete'; fileId: string }
  | { type: 'cancel' }

export type SignalData =
  | { kind: 'offer' | 'answer'; connId: string; sdp: RTCSessionDescriptionInit }
  | { kind: 'candidate'; connId: string; candidate: RTCIceCandidateInit }
  | { kind: 'reconnect'; connId: string }

export interface RoomPeer {
  peerId: string
  sessionId: string
  role: 'host' | 'receiver'
  online: boolean
}

/** cyrb53: a fast, well-mixed 53-bit string hash. Not cryptographic. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/**
 * The id depends only on name, size and modified time, so a sender who
 * reloads the page and picks the same file again gets the same id and
 * receivers can carry on where they stopped.
 */
export function makeFileMeta(file: {
  name: string
  size: number
  type: string
  lastModified: number
}): FileMeta {
  return {
    id: hash53(`${file.name}\n${file.size}\n${file.lastModified}`),
    name: file.name,
    size: file.size,
    mime: file.type || 'application/octet-stream',
    chunkSize: CHUNK_SIZE,
    totalChunks: Math.ceil(file.size / CHUNK_SIZE),
  }
}

export function expectedChunkBytes(meta: FileMeta, index: number): number {
  if (index < 0 || index >= meta.totalChunks) return 0
  if (index < meta.totalChunks - 1) return meta.chunkSize
  return meta.size - meta.chunkSize * (meta.totalChunks - 1)
}

export function encodeChunk(stream: number, index: number, payload: Uint8Array): ArrayBuffer {
  const frame = new ArrayBuffer(HEADER_BYTES + payload.byteLength)
  const view = new DataView(frame)
  view.setUint32(0, stream)
  view.setUint32(4, index)
  new Uint8Array(frame, HEADER_BYTES).set(payload)
  return frame
}

export function decodeChunk(
  frame: ArrayBuffer
): { stream: number; index: number; payload: Uint8Array } | null {
  if (frame.byteLength < HEADER_BYTES) return null
  const view = new DataView(frame)
  return {
    stream: view.getUint32(0),
    index: view.getUint32(4),
    payload: new Uint8Array(frame, HEADER_BYTES),
  }
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

function isFileMeta(value: unknown): value is FileMeta {
  if (!value || typeof value !== 'object') return false
  const meta = value as Record<string, unknown>
  return (
    typeof meta.id === 'string' &&
    typeof meta.name === 'string' &&
    typeof meta.mime === 'string' &&
    isCount(meta.size) &&
    isCount(meta.totalChunks) &&
    isCount(meta.chunkSize) &&
    meta.chunkSize > 0 &&
    meta.totalChunks === Math.ceil(meta.size / meta.chunkSize)
  )
}

/** Parse a text frame from the other side. Anything malformed is null. */
export function parseControl(text: string): ControlMessage | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const message = raw as Record<string, unknown>

  switch (message.type) {
    case 'file':
      if (message.file === null) return { type: 'file', file: null }
      return isFileMeta(message.file) ? { type: 'file', file: message.file } : null
    case 'request':
      return typeof message.fileId === 'string' && isCount(message.stream) && isCount(message.start)
        ? { type: 'request', fileId: message.fileId, stream: message.stream, start: message.start }
        : null
    case 'ack':
      return isCount(message.stream) && isCount(message.bytes)
        ? { type: 'ack', stream: message.stream, bytes: message.bytes }
        : null
    case 'complete':
      return typeof message.fileId === 'string'
        ? { type: 'complete', fileId: message.fileId }
        : null
    case 'cancel':
      return { type: 'cancel' }
    default:
      return null
  }
}
