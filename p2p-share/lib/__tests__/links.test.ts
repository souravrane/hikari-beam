import test from 'node:test'
import assert from 'node:assert/strict'
import { honorsReconnect, linkIsStale } from '../links.ts'
import type { RoomPeer } from '../protocol.ts'

const host: RoomPeer = { peerId: 'host-peer', sessionId: 'host-s1', role: 'host', online: true }
const guest: RoomPeer = { peerId: 'guest-peer', sessionId: 'guest-s1', role: 'receiver', online: true }
const toGuest = { peerId: 'guest-peer', remoteSession: 'guest-s1' }
const toHost = { peerId: 'host-peer', remoteSession: 'host-s1' }

// After the signaling server restarts it has forgotten everyone. Whoever
// rejoins first sees a room without the other side, while the direct
// connection between the two browsers is still up and carrying data.

test('host keeps a working connection to someone the server no longer lists', () => {
  assert.equal(linkIsStale({ role: 'host', link: { ...toGuest, connected: true }, peers: [] }), false)
})

test('host drops a dead connection to someone the server no longer lists', () => {
  assert.equal(linkIsStale({ role: 'host', link: { ...toGuest, connected: false }, peers: [] }), true)
})

test('host keeps a connection to a listed receiver, working or not', () => {
  assert.equal(linkIsStale({ role: 'host', link: { ...toGuest, connected: true }, peers: [guest] }), false)
  assert.equal(linkIsStale({ role: 'host', link: { ...toGuest, connected: false }, peers: [guest] }), false)
})

test('receiver keeps a working connection while the server lists no sender', () => {
  assert.equal(linkIsStale({ role: 'receiver', link: { ...toHost, connected: true }, peers: [] }), false)
})

test('receiver drops a dead connection while the server lists no sender', () => {
  assert.equal(linkIsStale({ role: 'receiver', link: { ...toHost, connected: false }, peers: [] }), true)
})

test('receiver keeps the connection to the listed sender', () => {
  assert.equal(linkIsStale({ role: 'receiver', link: { ...toHost, connected: true }, peers: [host] }), false)
  assert.equal(linkIsStale({ role: 'receiver', link: { ...toHost, connected: false }, peers: [host] }), false)
})

test('receiver drops the connection when the sender reloaded their page', () => {
  const reloaded = { ...host, sessionId: 'host-s2' }
  assert.equal(linkIsStale({ role: 'receiver', link: { ...toHost, connected: true }, peers: [reloaded] }), true)
})

test('receiver drops the connection when someone else is now the sender', () => {
  const other = { ...host, peerId: 'other-peer' }
  assert.equal(linkIsStale({ role: 'receiver', link: { ...toHost, connected: true }, peers: [other] }), true)
})

// ---- reconnect requests ("nudges") from a receiver

const live = { connId: 'conn-3', status: 'connecting' as const, closed: false }

test('sender ignores a request about an older connection while a newer attempt is running', () => {
  assert.equal(honorsReconnect({ link: live, requestConnId: 'conn-1' }), false)
})

test('sender acts on a request about the connection it is currently trying', () => {
  assert.equal(honorsReconnect({ link: live, requestConnId: 'conn-3' }), true)
})

test('sender acts on any request once its own attempts have failed', () => {
  // The receiver was unreachable while the sender used up its attempts, so it
  // only knows the connection from before the outage.
  assert.equal(honorsReconnect({ link: { ...live, status: 'failed' }, requestConnId: 'conn-1' }), true)
  assert.equal(honorsReconnect({ link: { ...live, closed: true }, requestConnId: 'conn-1' }), true)
})

test('sender acts on a request when it has no connection to that person', () => {
  assert.equal(honorsReconnect({ link: null, requestConnId: 'conn-1' }), true)
})

test('sender acts on a request from a receiver that has no connection at all', () => {
  assert.equal(honorsReconnect({ link: live, requestConnId: '' }), true)
})
