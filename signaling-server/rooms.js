// Room state for the signaling server.
//
// Peers are keyed by a peerId the browser keeps across reloads, never by
// socket id, so a refresh or a signaling reconnect is the same person. The
// host role belongs to whoever holds the room's host token; it is never
// handed to a receiver because the host's socket dropped.

const ROOM_ID = /^[a-z0-9]{8}$/;
const OPAQUE_ID = /^[A-Za-z0-9_-]{8,64}$/;

const isId = (value) => typeof value === "string" && OPAQUE_ID.test(value);

class RoomRegistry {
  constructor({ peerGraceMs = 60000, now = Date.now } = {}) {
    this.peerGraceMs = peerGraceMs;
    this.now = now;
    this.rooms = new Map(); // roomId -> { hostToken, hostPeerId, peers: Map<peerId, peer> }
    this.sockets = new Map(); // socketId -> { roomId, peerId }
  }

  join({
    roomId,
    peerId,
    sessionId,
    socketId,
    hostToken = null,
    claimHost = false,
    peerKey = null,
  }) {
    if (typeof roomId !== "string" || !ROOM_ID.test(roomId)) {
      return { ok: false, error: "Invalid room code" };
    }
    if (!isId(peerId) || !isId(sessionId)) {
      return { ok: false, error: "Invalid client identity" };
    }
    if (hostToken !== null && hostToken !== undefined && !isId(hostToken)) {
      return { ok: false, error: "Invalid host token" };
    }
    if (peerKey !== null && peerKey !== undefined && !isId(peerKey)) {
      return { ok: false, error: "Invalid client identity" };
    }

    // Peer ids are visible to everyone in the room, so on their own they prove
    // nothing. The key a peer first joined with is never sent to others; a
    // join that names an existing peer must present the same one.
    const known = this.rooms.get(roomId)?.peers.get(peerId);
    if (known && known.peerKey && known.peerKey !== peerKey) {
      return { ok: false, error: "identity-taken" };
    }

    // A socket that was in another room (or under another id) leaves it first.
    const previous = this.sockets.get(socketId);
    if (previous && (previous.roomId !== roomId || previous.peerId !== peerId)) {
      this.leave(socketId);
    }

    let room = this.rooms.get(roomId);
    if (!room) {
      room = { hostToken: null, hostPeerId: null, peers: new Map() };
      this.rooms.set(roomId, room);
    }

    const wantsHost = Boolean(claimHost && hostToken);
    if (wantsHost && room.hostToken === null) {
      room.hostToken = hostToken;
    }

    let role = "receiver";
    if (wantsHost && hostToken === room.hostToken) {
      const current = room.hostPeerId ? room.peers.get(room.hostPeerId) : null;
      const seatFree = !current || !current.online || room.hostPeerId === peerId;
      if (seatFree) {
        if (current && room.hostPeerId !== peerId) {
          // The host came back in a new tab; the old, offline entry is stale.
          room.peers.delete(room.hostPeerId);
        }
        room.hostPeerId = peerId;
        role = "host";
      }
    }

    if (role === "receiver" && room.hostPeerId === peerId) {
      room.hostPeerId = null;
    }

    const existing = room.peers.get(peerId);
    let replacedSocketId = null;
    if (existing && existing.socketId && existing.socketId !== socketId) {
      replacedSocketId = existing.socketId;
      this.sockets.delete(existing.socketId);
    }

    room.peers.set(peerId, {
      peerId,
      sessionId,
      socketId,
      role,
      online: true,
      offlineSince: null,
      peerKey: peerKey ?? existing?.peerKey ?? null,
    });
    this.sockets.set(socketId, { roomId, peerId });

    return { ok: true, role, replacedSocketId };
  }

  disconnect(socketId) {
    const entry = this.sockets.get(socketId);
    if (!entry) return null;
    this.sockets.delete(socketId);

    const peer = this.rooms.get(entry.roomId)?.peers.get(entry.peerId);
    if (!peer || peer.socketId !== socketId) return null;

    peer.online = false;
    peer.socketId = null;
    peer.offlineSince = this.now();
    return entry;
  }

  leave(socketId) {
    const entry = this.sockets.get(socketId);
    if (!entry) return null;
    this.sockets.delete(socketId);

    const room = this.rooms.get(entry.roomId);
    const peer = room?.peers.get(entry.peerId);
    if (!room || !peer || peer.socketId !== socketId) return null;

    this.removePeer(entry.roomId, room, entry.peerId);
    return { roomId: entry.roomId };
  }

  sweep() {
    const cutoff = this.now() - this.peerGraceMs;
    const changed = [];
    for (const [roomId, room] of [...this.rooms]) {
      let touched = false;
      for (const [peerId, peer] of [...room.peers]) {
        if (!peer.online && peer.offlineSince <= cutoff) {
          this.removePeer(roomId, room, peerId);
          touched = true;
        }
      }
      if (touched) changed.push(roomId);
    }
    return changed;
  }

  removePeer(roomId, room, peerId) {
    room.peers.delete(peerId);
    if (room.hostPeerId === peerId) room.hostPeerId = null;
    if (room.peers.size === 0) this.rooms.delete(roomId);
  }

  snapshot(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    return {
      roomId,
      peers: [...room.peers.values()].map(({ peerId, sessionId, role, online }) => ({
        peerId,
        sessionId,
        role,
        online,
      })),
    };
  }

  lookup(socketId) {
    return this.sockets.get(socketId) ?? null;
  }

  socketOf(roomId, peerId) {
    const peer = this.rooms.get(roomId)?.peers.get(peerId);
    return peer && peer.online ? peer.socketId : null;
  }

  stats() {
    let peers = 0;
    for (const room of this.rooms.values()) peers += room.peers.size;
    return { rooms: this.rooms.size, peers };
  }
}

module.exports = { RoomRegistry };
