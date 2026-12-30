import type { RoomPeer } from './protocol.ts'

/**
 * Should a peer connection be closed, given who the server says is in the room?
 *
 * The server's list is not the whole truth: after it restarts it has
 * forgotten everyone, and each browser rejoins on its own schedule. A
 * connection that is up and carrying data is kept until the server names a
 * different session for the other side (they reloaded) or a different sender.
 */
export function linkIsStale(input: {
  role: 'host' | 'receiver'
  link: { peerId: string; remoteSession: string; connected: boolean }
  /** Everyone else in the room, according to the server. */
  peers: RoomPeer[]
}): boolean {
  const { role, link, peers } = input

  if (role === 'host') {
    const listed = peers.some((peer) => peer.role === 'receiver' && peer.peerId === link.peerId)
    return !listed && !link.connected
  }

  const host = peers.find((peer) => peer.role === 'host')
  if (!host) return !link.connected
  return host.peerId !== link.peerId || host.sessionId !== link.remoteSession
}

/**
 * Should the sender start a fresh connection when a receiver asks for one?
 *
 * A receiver names the connection it is talking about. While the sender is
 * already trying a newer one, a request about an older one is out of date and
 * is ignored so the two sides do not keep restarting each other. Once the
 * sender's own attempts are over, any request is a sign the receiver is
 * reachable again and worth another try.
 */
export function honorsReconnect(input: {
  /** The sender's current connection to that receiver, if any. */
  link: { connId: string; status: string; closed: boolean } | null
  /** The connection the receiver is asking about; empty when it has none. */
  requestConnId: string
}): boolean {
  const { link, requestConnId } = input
  if (!link || link.closed || link.status === 'failed') return true
  if (!requestConnId) return true
  return link.connId === requestConnId
}
