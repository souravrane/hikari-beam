const test = require("node:test");
const assert = require("node:assert/strict");
const { io: connect } = require("socket.io-client");
const { createSignalingServer } = require("../server");

const ROOM = "abcd1234";
const TOKEN = "token-aaaaaaaa";

async function startServer() {
  const server = createSignalingServer({ env: {} });
  await new Promise((resolve) => server.httpServer.listen(0, resolve));
  const url = `http://localhost:${server.httpServer.address().port}`;
  return { server, url };
}

function client(url, identity) {
  const socket = connect(url, { transports: ["websocket"], reconnection: false });
  const states = [];
  const signals = [];
  socket.on("room-state", (state) => states.push(state));
  socket.on("signal", (signal) => signals.push(signal));
  const join = () =>
    new Promise((resolve) =>
      socket.emit("join", { roomId: ROOM, ...identity }, resolve)
    );
  return { socket, states, signals, join };
}

async function until(check, label) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`timed out waiting for: ${label}`);
}

const hostIdentity = (sessionId) => ({
  peerId: "host-peer-0001",
  sessionId,
  hostToken: TOKEN,
  claimHost: true,
});
const receiverIdentity = {
  peerId: "recv-peer-0001",
  sessionId: "session-r1",
  hostToken: null,
  claimHost: false,
};

const hostIn = (state) => state.peers.find((p) => p.role === "host");

test("host refresh keeps host and receiver sees host online again", async (t) => {
  const { server, url } = await startServer();
  const sockets = [];
  t.after(async () => {
    sockets.forEach((s) => s.disconnect());
    await server.close();
  });

  const host = client(url, hostIdentity("session-h1"));
  sockets.push(host.socket);
  assert.equal((await host.join()).role, "host");

  const receiver = client(url, receiverIdentity);
  sockets.push(receiver.socket);
  assert.equal((await receiver.join()).role, "receiver");

  host.socket.disconnect();
  const offline = await until(
    () => receiver.states.find((s) => hostIn(s) && !hostIn(s).online),
    "receiver sees host offline"
  );
  assert.equal(offline.peers.find((p) => p.peerId === "recv-peer-0001").role, "receiver");

  const hostAgain = client(url, hostIdentity("session-h2"));
  sockets.push(hostAgain.socket);
  const ack = await hostAgain.join();
  assert.equal(ack.role, "host");

  const online = await until(
    () => receiver.states.find((s) => hostIn(s)?.sessionId === "session-h2"),
    "receiver sees host back with a new session"
  );
  assert.equal(hostIn(online).online, true);
  assert.equal(hostIn(online).peerId, "host-peer-0001");
});

test("signal is relayed by peerId after the target reconnects", async (t) => {
  const { server, url } = await startServer();
  const sockets = [];
  t.after(async () => {
    sockets.forEach((s) => s.disconnect());
    await server.close();
  });

  const host = client(url, hostIdentity("session-h1"));
  sockets.push(host.socket);
  await host.join();

  const first = client(url, receiverIdentity);
  sockets.push(first.socket);
  await first.join();
  first.socket.disconnect();

  const second = client(url, receiverIdentity);
  sockets.push(second.socket);
  await second.join();

  host.socket.emit("signal", { to: "recv-peer-0001", data: { kind: "offer" } });
  const received = await until(() => second.signals[0], "signal on new socket");
  assert.deepEqual(received, { from: "host-peer-0001", data: { kind: "offer" } });
});

test("a superseded socket is told it was replaced", async (t) => {
  const { server, url } = await startServer();
  const sockets = [];
  t.after(async () => {
    sockets.forEach((s) => s.disconnect());
    await server.close();
  });

  const first = client(url, receiverIdentity);
  sockets.push(first.socket);
  let replaced = false;
  first.socket.on("replaced", () => (replaced = true));
  await first.join();

  const second = client(url, receiverIdentity);
  sockets.push(second.socket);
  await second.join();

  await until(() => replaced, "replaced event");
  await until(() => first.socket.disconnected, "old socket disconnected");
  const state = server.registry.snapshot(ROOM);
  assert.equal(state.peers.length, 1);
  assert.equal(state.peers[0].online, true);
});

test("join ack carries iceServers and room state", async (t) => {
  const { server, url } = await startServer();
  const host = client(url, hostIdentity("session-h1"));
  t.after(async () => {
    host.socket.disconnect();
    await server.close();
  });

  const ack = await host.join();
  assert.equal(ack.ok, true);
  assert.equal(ack.hasTurn, false);
  assert.ok(ack.iceServers[0].urls[0].startsWith("stun:"));
  assert.equal(ack.state.peers[0].peerId, "host-peer-0001");
});

test("join with a malformed room is refused", async (t) => {
  const { server, url } = await startServer();
  const socket = connect(url, { transports: ["websocket"], reconnection: false });
  t.after(async () => {
    socket.disconnect();
    await server.close();
  });

  const ack = await new Promise((resolve) =>
    socket.emit("join", { roomId: "nope", peerId: "recv-peer-0001", sessionId: "session-r1" }, resolve)
  );
  assert.equal(ack.ok, false);
  assert.equal(typeof ack.error, "string");
});
