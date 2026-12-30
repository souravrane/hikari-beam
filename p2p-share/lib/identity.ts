// Who this browser tab is, and which rooms it created.
//
//   peerId      sessionStorage  one per tab, survives reload
//   sessionId   memory          one per page load
//   host token  localStorage    one per room created here; proves host role
//   role        sessionStorage  what the server last said this tab is

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const ROOM_ID = /^[a-z0-9]{8}$/
const HOST_PREFIX = 'hikari:host:'
const TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const RESUME_MAX_AGE_MS = 24 * 60 * 60 * 1000

interface StoredToken {
  token: string
  at: number
}

export function randomId(length = 20): string {
  const values = new Uint32Array(length)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(values)
  } else {
    for (let i = 0; i < length; i++) values[i] = Math.floor(Math.random() * 2 ** 32)
  }
  let id = ''
  for (let i = 0; i < length; i++) id += ALPHABET[values[i] % ALPHABET.length]
  return id
}

export function generateRoomId(): string {
  return randomId(8)
}

export function isValidRoomId(roomId: string): boolean {
  return ROOM_ID.test(roomId)
}

let sessionId: string | null = null

export function getSessionId(): string {
  if (!sessionId) sessionId = randomId()
  return sessionId
}

export function getPeerId(): string {
  try {
    let id = sessionStorage.getItem('hikari:peer')
    if (!id) {
      id = randomId()
      sessionStorage.setItem('hikari:peer', id)
    }
    return id
  } catch {
    // Storage blocked (private mode in some browsers): one id per page load.
    return getSessionId()
  }
}

let memoryKey: string | null = null

/**
 * A secret that goes with this tab's peer id. Everyone in a room can see
 * peer ids; the key is only ever sent to the server, which uses it to tell
 * the real owner of an id from someone who copied it.
 */
export function getPeerKey(): string {
  try {
    let key = sessionStorage.getItem('hikari:peerkey')
    if (!key) {
      key = randomId(24)
      sessionStorage.setItem('hikari:peerkey', key)
    }
    return key
  } catch {
    if (!memoryKey) memoryKey = randomId(24)
    return memoryKey
  }
}

/** Start over with a new peer id and key (the server refused the old pair). */
export function resetPeerIdentity(): void {
  try {
    sessionStorage.removeItem('hikari:peer')
    sessionStorage.removeItem('hikari:peerkey')
  } catch {
    // Storage blocked: the id is per page load anyway.
  }
  memoryKey = null
}

function readToken(key: string): StoredToken | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null')
    return parsed && typeof parsed.token === 'string' && typeof parsed.at === 'number'
      ? parsed
      : null
  } catch {
    return null
  }
}

function hostKeys(): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(HOST_PREFIX))
  } catch {
    return []
  }
}

/** Make this browser the owner of a new room. */
export function createHostToken(roomId: string): string {
  const token = randomId(32)
  try {
    for (const key of hostKeys()) {
      const stored = readToken(key)
      if (!stored || Date.now() - stored.at > TOKEN_MAX_AGE_MS) localStorage.removeItem(key)
    }
    localStorage.setItem(HOST_PREFIX + roomId, JSON.stringify({ token, at: Date.now() }))
    sessionStorage.setItem(`hikari:role:${roomId}`, 'host')
  } catch {
    // Without storage the role is lost on reload, but the room still works.
  }
  return token
}

export function getHostToken(roomId: string): string | null {
  return readToken(HOST_PREFIX + roomId)?.token ?? null
}

export function forgetHostToken(roomId: string): void {
  try {
    localStorage.removeItem(HOST_PREFIX + roomId)
    sessionStorage.removeItem(`hikari:role:${roomId}`)
  } catch {
    // nothing to forget
  }
}

/** The most recent room this browser created in the last day, if any. */
export function lastHostedRoom(): string | null {
  let latest: { roomId: string; at: number } | null = null
  for (const key of hostKeys()) {
    const stored = readToken(key)
    const roomId = key.slice(HOST_PREFIX.length)
    if (!stored || !isValidRoomId(roomId)) continue
    if (Date.now() - stored.at > RESUME_MAX_AGE_MS) continue
    if (!latest || stored.at > latest.at) latest = { roomId, at: stored.at }
  }
  return latest?.roomId ?? null
}

export function rememberRole(roomId: string, role: 'host' | 'receiver'): void {
  try {
    sessionStorage.setItem(`hikari:role:${roomId}`, role)
  } catch {
    // best effort
  }
}

/**
 * Claim the host seat only if this browser created the room and this tab has
 * not already been told it is a receiver (a second tab opened on the link).
 */
export function shouldClaimHost(roomId: string): boolean {
  if (!getHostToken(roomId)) return false
  try {
    return sessionStorage.getItem(`hikari:role:${roomId}`) !== 'receiver'
  } catch {
    return true
  }
}
