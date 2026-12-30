const test = require("node:test");
const assert = require("node:assert/strict");
const { RoomRegistry } = require("../rooms");

const ROOM = "abcd1234";
const HOST = "host-peer-0001";
const RECV = "recv-peer-0001";
const TOKEN = "token-aaaaaaaa";

function host(overrides = {}) {
  return {
    roomId: ROOM,
    peerId: HOST,
    sessionId: "session-h1",
    socketId: "sock-h1",
    hostToken: TOKEN,
    claimHost: true,
    ...overrides,
  };
}

function receiver(overrides = {}) {
  return {
    roomId: ROOM,
    peerId: RECV,
    sessionId: "session-r1",
    socketId: "sock-r1",
    hostToken: null,
    claimHost: false,
    ...overrides,
  };
}

function peer(registry, peerId) {
  return registry.snapshot(ROOM).peers.find((p) => p.peerId === peerId);
}

test("first claimant becomes host", () => {
  const registry = new RoomRegistry();
  const result = registry.join(host());
  assert.equal(result.ok, true);
  assert.equal(result.role, "host");
  assert.deepEqual(registry.snapshot(ROOM).peers, [
    { peerId: HOST, sessionId: "session-h1", role: "host", online: true },
  ]);
});

test("receiver without token is receiver", () => {
  const registry = new RoomRegistry();
  registry.join(host());
  assert.equal(registry.join(receiver()).role, "receiver");
});

test("receiver arriving before the host does not become host", () => {
  const registry = new RoomRegistry();
  assert.equal(registry.join(receiver()).role, "receiver");
  assert.equal(registry.join(host()).role, "host");
});

test("host keeps role after disconnect and re-join with new socket", () => {
  const registry = new RoomRegistry();
  registry.join(host());
  registry.join(receiver());

  registry.disconnect("sock-h1");
  assert.equal(peer(registry, HOST).online, false);
  assert.equal(peer(registry, HOST).role, "host");
  assert.equal(peer(registry, RECV).role, "receiver");

  const back = registry.join(host({ socketId: "sock-h2", sessionId: "session-h2" }));
  assert.equal(back.role, "host");
  assert.deepEqual(peer(registry, HOST), {
    peerId: HOST,
    sessionId: "session-h2",
    role: "host",
    online: true,
  });
  assert.equal(peer(registry, RECV).role, "receiver");
});

test("receiver re-join keeps peerId and reports replaced socket", () => {
  const registry = new RoomRegistry();
  registry.join(host());
  registry.join(receiver());

  const again = registry.join(receiver({ socketId: "sock-r2" }));
  assert.equal(again.replacedSocketId, "sock-r1");
  assert.equal(registry.snapshot(ROOM).peers.length, 2);
  assert.equal(registry.socketOf(ROOM, RECV), "sock-r2");
  assert.equal(registry.lookup("sock-r1"), null);
});

test("wrong token cannot take host", () => {
  const registry = new RoomRegistry();
  registry.join(host());
  registry.disconnect("sock-h1");
  const intruder = registry.join(
    receiver({ hostToken: "token-bbbbbbbb", claimHost: true })
  );
  assert.equal(intruder.role, "receiver");
});

test("second tab with token while host online is receiver", () => {
  const registry = new RoomRegistry();
  registry.join(host());
  const secondTab = registry.join(
    receiver({ hostToken: TOKEN, claimHost: true })
  );
  assert.equal(secondTab.role, "receiver");
  assert.equal(peer(registry, HOST).role, "host");
});

test("new tab with token takes over when the old host is offline", () => {
  const registry = new RoomRegistry();
  registry.join(host());
  registry.disconnect("sock-h1");
  const newTab = registry.join(
    host({ peerId: "host-peer-0002", socketId: "sock-h9" })
  );
  assert.equal(newTab.role, "host");
  assert.equal(peer(registry, HOST), undefined);
  assert.equal(peer(registry, "host-peer-0002").role, "host");
});

test("late disconnect of replaced socket does not mark peer offline", () => {
  const registry = new RoomRegistry();
  registry.join(receiver());
  registry.join(receiver({ socketId: "sock-r2" }));
  assert.equal(registry.disconnect("sock-r1"), null);
  assert.equal(peer(registry, RECV).online, true);
});

test("sweep removes peers offline past grace and deletes empty rooms", () => {
  let clock = 1000;
  const registry = new RoomRegistry({ peerGraceMs: 60000, now: () => clock });
  registry.join(host());
  registry.join(receiver());
  registry.disconnect("sock-r1");

  clock += 59000;
  assert.deepEqual(registry.sweep(), []);
  assert.equal(registry.snapshot(ROOM).peers.length, 2);

  clock += 2000;
  assert.deepEqual(registry.sweep(), [ROOM]);
  assert.equal(registry.snapshot(ROOM).peers.length, 1);

  registry.disconnect("sock-h1");
  clock += 61000;
  registry.sweep();
  assert.equal(registry.snapshot(ROOM), null);
  assert.deepEqual(registry.stats(), { rooms: 0, peers: 0 });
});

test("leave removes the peer immediately", () => {
  const registry = new RoomRegistry();
  registry.join(host());
  registry.join(receiver());
  assert.deepEqual(registry.leave("sock-r1"), { roomId: ROOM });
  assert.equal(peer(registry, RECV), undefined);
});

test("rejects malformed ids", () => {
  const registry = new RoomRegistry();
  assert.equal(registry.join(host({ roomId: "short" })).ok, false);
  assert.equal(registry.join(host({ roomId: "ABCD1234" })).ok, false);
  assert.equal(registry.join(host({ peerId: "x" })).ok, false);
  assert.equal(registry.join(host({ sessionId: 42 })).ok, false);
  assert.equal(registry.join(host({ hostToken: "bad token!" })).ok, false);
  assert.equal(registry.snapshot(ROOM), null);
});

test("host re-joining without a claim gives up the seat", () => {
  const registry = new RoomRegistry();
  registry.join(host());
  registry.join(host({ socketId: "sock-h2", claimHost: false }));
  assert.equal(peer(registry, HOST).role, "receiver");
  const other = registry.join(
    host({ peerId: "host-peer-0002", socketId: "sock-h3" })
  );
  assert.equal(other.role, "host");
});

// ---- identity: a peer id is public (everyone in the room sees it), the key is not

test("a join that reuses someone's peer id with another key is refused", () => {
  const rooms = new RoomRegistry();
  assert.equal(rooms.join(host({ peerKey: "key-of-the-real-host" })).role, "host");

  const impostor = rooms.join(
    host({ socketId: "sock-evil", sessionId: "session-evil", peerKey: "key-of-someone-else", hostToken: null, claimHost: false })
  );
  assert.deepEqual(impostor, { ok: false, error: "identity-taken" });

  const snapshot = rooms.snapshot(ROOM);
  assert.equal(snapshot.peers.length, 1);
  assert.equal(snapshot.peers[0].role, "host");
  assert.equal(rooms.socketOf(ROOM, HOST), "sock-h1", "the real host keeps its socket");
});

test("the same peer rejoining with its own key is accepted", () => {
  const rooms = new RoomRegistry();
  rooms.join(receiver({ peerKey: "key-of-the-receiver" }));
  const again = rooms.join(receiver({ socketId: "sock-r2", peerKey: "key-of-the-receiver" }));
  assert.equal(again.ok, true);
  assert.equal(again.replacedSocketId, "sock-r1");
});

test("a malformed peer key is refused", () => {
  const rooms = new RoomRegistry();
  assert.equal(rooms.join(receiver({ peerKey: "short" })).ok, false);
  assert.equal(rooms.join(receiver({ peerKey: 42 })).ok, false);
});
