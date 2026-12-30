# Reliable transfer and redesign

Date: 2026-12-30. Approved in conversation ("Build it all").

## Why

Transfers work on one machine and fail or stall over the internet. The owner
wants the app to work reliably between two people on different networks, and a
modern, minimal UI that is easy to understand.

## What was found

1. STUN only, no TURN, and a failed connection is logged but never retried.
2. The signaling server sleeps on Render's free plan (12.4 s first response
   measured) and the room page only says "Disconnected" while it wakes.
3. Host refresh deadlocks the room: the server hands the host role to the
   receiver, the returning host is told it is not host, nobody sends an offer
   (reproduced).
4. A signaling reconnect produces a new socket id, so the other side sees a
   stranger (reproduced).
5. The send loop is timer-paced (10 ms per 32 KB chunk, throttled in background
   tabs), reports "completed" when the channel has dropped, and the receiver
   assembles the file without checking every chunk arrived.
6. Only `lib/p2p-manager-fixed.ts` is live. `webrtc.ts`, `file-transfer.ts`,
   `idb.ts`, `resume-protocol.ts`, `p2p-manager.ts` are never imported.

## Goals

- Two people on different networks connect, or are told plainly why not.
- A refresh or network blip on either side recovers without anyone re-joining.
- A finished file is the whole file, or it is not reported as finished.
- One screen per job, one status line, no jargon.

## Non-goals

- Resume after the receiver reloads the page (no IndexedDB persistence).
- Streaming to disk; files are still assembled in memory.
- Multi-file, multi-seeder, end-to-end encryption beyond WebRTC's own DTLS.
- Cryptographic file hash. "Complete" means every chunk index and byte counted.

## Approaches considered

- **Patch `p2p-manager-fixed.ts` in place.** Smallest diff, but identity by
  socket id and role by localStorage are the root of findings 3 and 4, and the
  send loop has to be replaced anyway.
- **Revive the unused modules.** They were never run, depend on the same
  socket-id identity, and add IndexedDB that is out of scope.
- **Chosen: one new transfer layer and a server keyed by stable ids.** Pure
  logic (room state, framing, assembly, send loop) is split from browser glue
  so it can be tested with `node --test`.

## Design

### Identity and roles (server decides, clients obey)

- `peerId`: random, kept in `sessionStorage`, survives reload of the tab.
- `sessionId`: random per page load. A changed `sessionId` means the page was
  reloaded and its WebRTC connection is gone.
- `hostToken`: random, created with the room on the home page, kept in
  `localStorage` per room. The first valid token claims the room. A second
  browser tab holding the token while the host is online joins as a receiver.
- The server keeps peers by `peerId`. A disconnect marks the peer offline and
  removes it after a grace period. A re-join with the same `peerId` replaces
  the socket.
- The server broadcasts the whole `room-state` on every change. Clients act on
  state, not on individual join/leave events.

### Connections

- Star topology. The host always makes the offer, so there is no glare.
- Each `RTCPeerConnection` has a `connId`. Signals carry it. A new `connId`
  replaces the receiver's connection, the same `connId` is an ICE restart.
- ICE servers come from the server in the join reply: public STUN always, TURN
  from static env vars or minted from a Cloudflare TURN key.
- Recovery ladder on the host: `disconnected` for 3 s or `failed` leads to an
  ICE restart, then a full reconnect, up to 3 attempts, then a visible
  "Couldn't connect" with Retry.
- The UI shows whether the connection is direct or relayed.

### Transfer protocol (data channel "file", ordered, reliable)

- Control messages are JSON strings: `file` (host announces file or null),
  `request` (receiver asks for chunks from index N on stream S), `ack`,
  `complete`, `cancel`.
- Chunks are binary frames: `u32 stream`, `u32 index`, payload (64 KiB).
- The host paces sending on `bufferedAmount` and `bufferedamountlow`. No timers.
- The receiver accepts only the next expected index on the current stream. A
  gap or wrong size makes it re-request from the next expected index on a new
  stream, so stale frames are ignored.
- After a reconnect the receiver re-requests from where it stopped. If the host
  reloaded, it picks the same file again (same name, size, modified time gives
  the same file id) and receivers resume.
- "Complete" requires chunk count and byte count to match the announced file.

### UI

- Home: one drop zone ("Choose a file to send") and a "Have a code?" field.
- Room, sender: file card, share link with copy, list of people with one status
  each (connecting, ready, sending with percent/speed/time left, delivered,
  reconnecting, couldn't connect).
- Room, receiver: file card with Download, then progress, then "Saved".
- One status line for the server connection, including "Waking the server".
- Neutral light and dark theme with a single warm accent.

## Calls made by the builder (not decided by the owner)

- 64 KiB chunks, 4 MiB send-buffer high-water mark, 1 MiB low threshold.
- Speed and time-left use the existing `Holt` smoother; the React-bound
  `useEtaPredictor` hook goes away with the old manager.
- Tests use Node's built-in runner (type stripping for the TypeScript modules,
  needs Node 22.18 or newer to run tests; the app itself still builds on 18).
- Unused `lib/` modules are deleted.
