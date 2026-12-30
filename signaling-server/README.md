# Hikari Beam signaling server

A small Socket.IO server that lets two browsers find each other and set up a
direct WebRTC connection. No file data passes through it.

## Run

```bash
npm install
npm start        # node server.js, port 3001
npm test         # node --test
```

## What it does

- Keeps a list of who is in each room (`rooms.js`). People are identified by a
  `peerId` the browser keeps for the tab, so a dropped socket that reconnects
  is the same person, not a stranger.
- Peer ids are visible to everyone in a room, so each one is tied to a
  `peerKey` only the server sees. A join that names an existing peer with a
  different key is refused with `identity-taken`.
- Decides who the sender is. The browser that creates a room stores a secret
  host token; only a browser presenting that token can take the sender seat.
  A receiver is never promoted when the sender drops.
- Relays WebRTC offers, answers and ICE candidates between two people in the
  same room.
- Hands out the ICE server list (STUN, plus TURN when configured) in the join
  reply (`ice.js`).
- Forgets a disconnected person after 60 seconds and deletes empty rooms.

## Socket.IO events

Client to server

| Event | Payload | Reply |
| --- | --- | --- |
| `join` | `{ roomId, peerId, peerKey, sessionId, hostToken?, claimHost? }` | ack `{ ok, role, state, iceServers, hasTurn }` or `{ ok: false, error }` |
| `signal` | `{ to: peerId, data }` | none; relayed to that person as `signal { from, data }` |
| `leave` | none | none |

Server to client

| Event | Payload |
| --- | --- |
| `room-state` | `{ roomId, peers: [{ peerId, sessionId, role, online }] }`, sent on every change |
| `signal` | `{ from: peerId, data }` |
| `replaced` | sent to a socket when the same person joined from a newer one |

`GET /health` returns `{ status, rooms, peers, uptime }`.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Port to listen on. Default 3001. |
| `ALLOWED_ORIGINS` | Extra allowed web origins, comma separated. Localhost and `*.onrender.com`, `*.vercel.app`, `*.netlify.app`, `*.railway.app`, `*.herokuapp.com` are allowed already. |
| `CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_API_TOKEN` | Cloudflare Realtime TURN key. The server asks Cloudflare for short lived credentials and caches them for 12 hours. |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Any other TURN service with fixed credentials (for example your own coturn). `TURN_URLS` is comma separated. |

### Why TURN matters

Without TURN the server only offers STUN, which works when at least one side
has a router that allows direct connections. On mobile data, many office and
university networks, and some home routers it does not, and those people see
"Couldn't connect". A TURN relay is what makes the app work for them. Set one
of the two groups above, restart the server, and the log line at startup
changes from "No TURN relay configured" to "TURN relay configured".

To check a relay really works, run the web app with
`NEXT_PUBLIC_FORCE_RELAY=1`. Every connection is then forced through the relay
and the room shows "Relayed" next to each person.

## Limits

- Rooms live in memory. A restart forgets them, and browsers rejoin by
  themselves; transfers that are already running are not interrupted.
- After a restart the first browser to present a host token for a room
  becomes its sender, because the server no longer knows the original token.
  Someone with the room link and a modified client could use that moment to
  take the sender seat.
- `TURN_URLS` entries that do not start with `turn:` or `turns:` are ignored
  and reported in the log.
- One instance only. Running several needs a shared store and the Socket.IO
  Redis adapter.
