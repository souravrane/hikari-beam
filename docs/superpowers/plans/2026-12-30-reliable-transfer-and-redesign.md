# Reliable Transfer and Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make transfers between two people on different networks reliable and recoverable, and replace the UI with a minimal one.

**Architecture:** The signaling server keys peers by a stable `peerId` and decides roles from a host token; it broadcasts whole room state. The client is a non-React `RoomClient` (socket + WebRTC glue) built on small pure modules (framing, assembly, send loop, speed) that are unit tested. React reads a snapshot through one hook.

**Tech Stack:** Node 18 + Express + Socket.IO 4 (server); Next.js 14 App Router + TypeScript + Tailwind 3 (client); `node --test` for both.

**Spec:** `docs/superpowers/specs/2026-12-30-reliable-transfer-and-redesign-design.md`

## Global Constraints

- No new runtime dependencies. `socket.io-client` is added to the server as a dev dependency for its integration test only.
- App must still build on Node 18. Client unit tests need Node 22.18+ (type stripping).
- Pure client modules import each other with explicit `.ts` extensions and `import type` for types, so Node can run them unbundled.
- Chunk payload 64 KiB (`65536`). Frame header 8 bytes: `u32 stream`, `u32 index`, big-endian.
- Send buffer: high-water `4 * 1024 * 1024`, low threshold `1024 * 1024`. No timers in the send path.
- Room id `/^[a-z0-9]{8}$/`. `peerId`, `sessionId`, `hostToken` match `/^[A-Za-z0-9_-]{8,64}$/`.
- Peer grace period 60 s. Host reconnect ladder: 3 s disconnected or `failed` → ICE restart → full reconnect, 4 attempts.
- The server never trusts a client's claim to be host without the room's token.

## Review Focus

1. Zero-byte file: receiver pressing Download gets an empty file marked complete. (Task 3: assembler, sender)
2. Channel closes mid-send: the send loop returns `closed`, never `done`. (Task 3: sender)
3. Frames from an abandoned stream arrive after a re-request: ignored, not counted. (Task 3: assembler)
4. Second tab in the same browser holds the host token while the host is online: joins as receiver. (Task 1: rooms)
5. A socket's `disconnect` arrives after the same peer has already re-joined on a new socket: peer stays online. (Task 1: rooms)

---

### Task 1: Room registry (server, pure)

**Files:** Create `signaling-server/rooms.js`, `signaling-server/test/rooms.test.js`. Modify `signaling-server/package.json` (`"test": "node --test test/"`).

**Interfaces (produces):**

```js
class RoomRegistry {
  constructor({ peerGraceMs = 60000, now = Date.now } = {})
  join({ roomId, peerId, sessionId, socketId, hostToken, claimHost })
    // -> { ok: true, role: 'host'|'receiver', replacedSocketId: string|null } | { ok: false, error: string }
  disconnect(socketId)   // -> { roomId, peerId } | null ; marks offline only if socketId is the peer's current socket
  leave(socketId)        // -> { roomId } | null ; removes the peer now
  sweep()                // -> roomId[] whose state changed ; drops peers offline > grace, deletes empty rooms
  snapshot(roomId)       // -> { roomId, peers: [{ peerId, sessionId, role, online }] } | null
  lookup(socketId)       // -> { roomId, peerId } | null
  socketOf(roomId, peerId) // -> socketId | null (online peers only)
  stats()                // -> { rooms, peers }
}
```

Role rule: the first join with `claimHost` and a token sets the room's token. A join is `host` when its token equals the room's token, `claimHost` is true, and the current host peer is absent, offline, or the same `peerId`. Everything else is `receiver`.

- [ ] Write tests: `first claimant becomes host`, `receiver without token is receiver`, `host keeps role after disconnect and re-join with new socket` (finding 3), `receiver re-join keeps peerId and reports replaced socket` (finding 4), `wrong token cannot take host`, `second tab with token while host online is receiver` (Review Focus 4), `late disconnect of replaced socket does not mark peer offline` (Review Focus 5), `sweep removes peers offline past grace and deletes empty rooms`, `rejects malformed ids`.
- [ ] Run `npm test` in `signaling-server/`: fails (module missing).
- [ ] Implement `RoomRegistry`.
- [ ] Run `npm test`: passes.

### Task 2: ICE config and server wiring

**Files:** Create `signaling-server/ice.js`, `signaling-server/test/ice.test.js`, `signaling-server/test/server.test.js`. Rewrite `signaling-server/server.js`. Modify `signaling-server/package.json`, `signaling-server/render.yaml`, `signaling-server/README.md`.

**Interfaces (produces):**

```js
// ice.js
async function getIceConfig(env = process.env, fetchImpl = fetch) // -> { iceServers: RTCIceServer[], hasTurn: boolean }
// server.js
function createSignalingServer({ registry, env }) // -> { httpServer, io, close() } ; listens only when run directly
```

Env: `TURN_URLS` (comma separated), `TURN_USERNAME`, `TURN_CREDENTIAL`; or `CLOUDFLARE_TURN_KEY_ID` + `CLOUDFLARE_TURN_API_TOKEN` (POST `https://rtc.live.cloudflare.com/v1/turn/keys/<id>/credentials/generate-ice-servers`, body `{"ttl":86400}`, cached 12 h, failure falls back to STUN). `ALLOWED_ORIGINS` (comma separated) adds to the CORS list; any `localhost`/`127.0.0.1` port is allowed.

Socket events: client `join(payload, ack)` → ack `{ ok, role, state, iceServers, hasTurn }`; client `signal({ to, data })` → target gets `signal({ from, data })`; client `leave()`; server `room-state(state)` to the room on every change; server `replaced` to a superseded socket, then disconnects it. Sweep every 5 s.

- [ ] Write `ice.test.js`: `stun only when no env`, `static turn from env`, `cloudflare response is used and cached`, `cloudflare failure falls back to stun`.
- [ ] Write `server.test.js` (real server on port 0, `socket.io-client`): `host refresh keeps host and receiver sees host online again`, `signal is relayed by peerId after the target reconnects`, `join ack carries iceServers`.
- [ ] Run: fail. Implement `ice.js`, rewrite `server.js`. Run: pass.

### Task 3: Transfer core (client, pure)

**Files:** Create in `p2p-share/lib/`: `protocol.ts`, `assembler.ts`, `sender.ts`, `speed.ts`, `format.ts`, and `__tests__/{protocol,assembler,sender,speed}.test.ts`. Modify `p2p-share/package.json` (`"test": "node --test lib/__tests__/"`), `p2p-share/tsconfig.json` (`allowImportingTsExtensions`).

**Interfaces (produces):**

```ts
// protocol.ts
export const CHUNK_SIZE = 65536, HEADER_BYTES = 8, HIGH_WATER = 4194304, LOW_WATER = 1048576
export interface FileMeta { id: string; name: string; size: number; mime: string; chunkSize: number; totalChunks: number }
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
export interface RoomPeer { peerId: string; sessionId: string; role: 'host' | 'receiver'; online: boolean }
export function makeFileMeta(f: { name: string; size: number; type: string; lastModified: number }): FileMeta
export function expectedChunkBytes(meta: FileMeta, index: number): number
export function encodeChunk(stream: number, index: number, payload: Uint8Array): ArrayBuffer
export function decodeChunk(frame: ArrayBuffer): { stream: number; index: number; payload: Uint8Array } | null
export function parseControl(text: string): ControlMessage | null

// assembler.ts
export class ChunkAssembler {
  constructor(meta: FileMeta)
  stream: number; readonly nextIndex: number; readonly bytes: number; readonly complete: boolean
  restart(): number                       // bumps and returns the stream number
  accept(frame: { stream: number; index: number; payload: Uint8Array }): 'ok' | 'ignored' | 'resync' | 'complete'
  toBlob(): Blob
}

// sender.ts
export interface ChunkChannel { readyState: string; bufferedAmount: number; send(data: ArrayBuffer): void
  addEventListener(type: string, fn: () => void): void; removeEventListener(type: string, fn: () => void): void }
export interface ChunkSource { size: number; slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } }
export function sendChunks(o: { source: ChunkSource; meta: FileMeta; channel: ChunkChannel; stream: number; start: number;
  isCancelled(): boolean; highWater?: number }): Promise<'done' | 'cancelled' | 'closed'>

// speed.ts
export class SpeedMeter { add(totalBytes: number, nowMs: number): void; readonly bytesPerSecond: number; eta(remainingBytes: number): number | null }

// format.ts
export function formatBytes(n: number): string; export function formatSpeed(bps: number): string
export function formatTimeLeft(seconds: number | null): string; export function peerLabel(peerId: string): string
```

`accept` rules: a frame on another stream or below `nextIndex` is `ignored`; an index above `nextIndex` or a payload whose length differs from `expectedChunkBytes` is `resync` (caller calls `restart()` and re-requests from `nextIndex`); otherwise the chunk is stored. Stored chunks are folded into a `Blob` part every 16 MiB.

- [ ] Write tests. Protocol: `frame round-trips`, `short frame decodes to null`, `last chunk size for 1 byte over a boundary`, `exact multiple has full last chunk`, `zero-byte file has zero chunks`, `same file gives same id`, `parseControl rejects junk`. Assembler: `in-order chunks complete with exact bytes`, `stale stream is ignored` (Review Focus 3), `gap asks for resync and keeps progress`, `wrong-size chunk asks for resync`, `zero-byte file is complete at once` (Review Focus 1), `blob equals source for a 20 MiB input`. Sender: `sends every chunk from start index`, `waits when bufferedAmount is above high water and resumes on bufferedamountlow`, `returns closed when channel closes mid-send` (Review Focus 2), `returns cancelled`, `zero-byte file returns done with no frames`. Speed: `steady rate converges`, `eta is null before two samples`.
- [ ] Run `npm test` in `p2p-share/`: fail. Implement. Run: pass.

### Task 4: Room client and hook

**Files:** Create `p2p-share/lib/identity.ts`, `pending-file.ts`, `room-client.ts`, `use-room.ts`.

**Interfaces (produces):**

```ts
// identity.ts
export function generateRoomId(): string; export function isValidRoomId(id: string): boolean
export function getPeerId(): string; export const SESSION_ID: string
export function createHostToken(roomId: string): string; export function getHostToken(roomId: string): string | null
export function forgetHostToken(roomId: string): void; export function lastHostedRoom(): string | null
export function rememberRole(roomId: string, role: 'host' | 'receiver'): void; export function shouldClaimHost(roomId: string): boolean

// room-client.ts
export type ServerStatus = 'connecting' | 'online' | 'reconnecting' | 'replaced'
export type LinkStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed'
export type Route = 'direct' | 'relayed' | null
export interface TransferView { status: 'idle' | 'active' | 'paused' | 'complete'; bytes: number; total: number; speed: number; eta: number | null }
export interface ReceiverView { peerId: string; online: boolean; link: LinkStatus; route: Route; transfer: TransferView }
export interface RoomSnapshot { server: ServerStatus; serverSlow: boolean; hasTurn: boolean; role: 'host' | 'receiver' | null
  file: FileMeta | null; receivers: ReceiverView[]; hostPresent: boolean; link: LinkStatus; route: Route
  download: TransferView & { savedUrl: string | null }; error: string | null }
export class RoomClient { constructor(o: { roomId: string; serverUrl: string; file?: File | null })
  start(): void; destroy(): void; subscribe(fn: () => void): () => void; getSnapshot(): RoomSnapshot
  shareFile(file: File): void; acceptFile(): void; cancelDownload(): void; saveFile(): void; retry(peerId?: string): void; leave(): void }

// use-room.ts
export function useRoom(roomId: string): { state: RoomSnapshot; client: RoomClient | null }
```

Behaviour is the spec's "Connections" and "Transfer protocol" sections. Signals are dropped while not joined; after every (re)join the host re-opens any link that is not connected. Snapshots are coalesced to at most one per 100 ms.

- [ ] Implement. `npm run type-check` and `npm run lint` pass.

### Task 5: Screens

**Files:** Rewrite `app/layout.tsx`, `app/globals.css`, `app/page.tsx`, `app/r/[roomId]/page.tsx`, `tailwind.config.ts`. Create components `DropZone`, `FileCard`, `ShareLink`, `PeopleList`, `ProgressBar`, `StatusLine`, `SenderView`, `ReceiverView`. Delete `FileSelector`, `MetadataDialog`, `PeerList`, `TransferControls`, `LoadingSkeleton`.

Screens and copy follow the spec's "UI" section. Every `LinkStatus`, `ServerStatus` and `TransferView.status` has visible copy.

- [ ] Implement. `npm run type-check`, `npm run lint`, `npm run build` pass.

### Task 6: Clean-up and docs

- [ ] Delete `lib/{webrtc,file-transfer,idb,resume-protocol,p2p-manager,p2p-manager-fixed,signaling,chunking,types}.ts` and `lib/eta/useEtaPredictor.ts`. Confirm nothing imports them.
- [ ] Update `README.md`, `CLAUDE.md`, `p2p-share/.env.example`, `signaling-server/README.md` to describe what now runs and how to add TURN keys.

### Task 7: End-to-end check in a browser

- [ ] Two tabs, local servers: send a 150 MB file with the sending tab in the background; received size matches.
- [ ] Reload the sender mid-transfer, pick the same file: receiver resumes and completes.
- [ ] Restart the signaling server mid-transfer: transfer keeps running, both sides return to "online".
- [ ] Reload the receiver: sender shows it reconnecting, then ready.
