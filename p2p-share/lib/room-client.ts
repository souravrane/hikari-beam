import { io } from 'socket.io-client'
import type { Socket } from 'socket.io-client'
import { ChunkAssembler } from './assembler.ts'
import {
  clearPendingFile,
  setPendingFile,
} from './pending-file.ts'
import {
  forgetHostToken,
  getHostToken,
  getPeerId,
  getPeerKey,
  resetPeerIdentity,
  getSessionId,
  randomId,
  rememberRole,
  shouldClaimHost,
} from './identity.ts'
import { LOW_WATER, decodeChunk, makeFileMeta, parseControl } from './protocol.ts'
import type { ControlMessage, FileMeta, RoomPeer, SignalData } from './protocol.ts'
import { FlowWindow } from './flow.ts'
import { honorsReconnect, linkIsStale } from './links.ts'
import { decideOffer } from './offer.ts'
import { sendChunks } from './sender.ts'
import { SpeedMeter } from './speed.ts'

export type ServerStatus = 'connecting' | 'online' | 'reconnecting' | 'replaced'
export type LinkStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed'
export type Route = 'direct' | 'relayed' | null

export interface TransferView {
  status: 'idle' | 'active' | 'paused' | 'complete'
  bytes: number
  total: number
  speed: number
  eta: number | null
}

export interface ReceiverView {
  peerId: string
  online: boolean
  link: LinkStatus
  route: Route
  transfer: TransferView
  /** No longer in the room; still listed because their transfer finished. */
  left: boolean
}

export interface RoomSnapshot {
  server: ServerStatus
  /** The signaling server is taking long to answer (it may be waking up). */
  serverSlow: boolean
  hasTurn: boolean
  role: 'host' | 'receiver' | null
  /** Host: the file being shared. Receiver: the file on offer. */
  file: FileMeta | null
  /** Host only. */
  receivers: ReceiverView[]
  /** Receiver only: the sender is in the room. */
  hostPresent: boolean
  /** Receiver only: the connection to the sender. */
  link: LinkStatus
  route: Route
  download: TransferView & { savedUrl: string | null }
  /** Receiver only: false while the sender is connected but has no file selected. */
  senderHasFile: boolean
  error: string | null
}

const IDLE_TRANSFER: TransferView = { status: 'idle', bytes: 0, total: 0, speed: 0, eta: null }

export const INITIAL_SNAPSHOT: RoomSnapshot = {
  server: 'connecting',
  serverSlow: false,
  hasTurn: false,
  role: null,
  file: null,
  receivers: [],
  hostPresent: false,
  link: 'idle',
  route: null,
  download: { ...IDLE_TRANSFER, savedUrl: null },
  senderHasFile: false,
  error: null,
}

/** How long a new connection may take before it is retried. */
const CONNECT_TIMEOUT_MS = 15000
/** How long a dropped connection may stay dropped before an ICE restart. */
const DISCONNECT_GRACE_MS = 3000
/** How long an ICE restart may take before a full reconnect. */
const RESTART_TIMEOUT_MS = 10000
/** Full connection attempts before giving up and showing Retry. */
const MAX_ATTEMPTS = 3
/** Receiver: how long to wait on a dead connection before asking the host for a new one. */
const RECEIVER_NUDGE_MS = 8000
/** Receiver: how long without a connection before showing "couldn't connect". */
const RECEIVER_GIVE_UP_MS = 60000
const SERVER_SLOW_MS = 4000
const FALLBACK_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
const EMIT_INTERVAL_MS = 100

type Timer = ReturnType<typeof setTimeout>

interface Link {
  peerId: string
  connId: string
  remoteSession: string
  pc: RTCPeerConnection
  dc: RTCDataChannel | null
  status: LinkStatus
  route: Route
  everConnected: boolean
  restarts: number
  candidates: RTCIceCandidateInit[]
  /** Serialises signaling work so offers, answers and candidates apply in order. */
  chain: Promise<void>
  timer: Timer | null
  closed: boolean
}

interface Outgoing {
  status: TransferView['status']
  stream: number
  acked: number
  meter: SpeedMeter
  /** Bumped to stop the running send loop. */
  run: number
  flow: FlowWindow | null
  /** The receiver's page load this progress belongs to; a reload starts them from nothing. */
  session: string
}

const newOutgoing = (): Outgoing => ({
  status: 'idle',
  stream: -1,
  acked: 0,
  meter: new SpeedMeter(),
  run: 0,
  flow: null,
  session: '',
})

/** Stop whatever send loop is running for this transfer. */
function stopSending(out: Outgoing): void {
  out.run++
  out.flow?.close()
  out.flow = null
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export class RoomClient {
  private readonly roomId: string
  private readonly serverUrl: string
  private selfId = getPeerId()
  private identityResets = 0
  private readonly forceRelay = process.env.NEXT_PUBLIC_FORCE_RELAY === '1'

  private socket: Socket | null = null
  private destroyed = false
  private joined = false
  private everOnline = false
  private server: ServerStatus = 'connecting'
  private serverSlow = false
  private slowTimer: Timer | null = null
  private hasTurn = false
  private iceServers: RTCIceServer[] = FALLBACK_ICE

  private role: 'host' | 'receiver' | null = null
  private peers: RoomPeer[] = []
  private links = new Map<string, Link>()
  private attempts = new Map<string, number>()
  private error: string | null = null

  // Host
  private file: File | null
  private meta: FileMeta | null = null
  private outgoing = new Map<string, Outgoing>()

  // Receiver
  private assembler: ChunkAssembler | null = null
  private downloadStatus: TransferView['status'] = 'idle'
  /** False while the sender is in the room without a file, e.g. right after they reloaded. */
  private senderHasFile = false
  private downloadMeter = new SpeedMeter()
  private savedUrl: string | null = null
  /** Last stream number used, so a new download never reuses an old one. */
  private lastStream = 0
  private giveUpTimer: Timer | null = null
  private nudgeTimer: Timer | null = null
  /** Host: whether each receiver was online in the last room state. */
  private seenOnline = new Map<string, boolean>()
  private gaveUp = false

  private listeners = new Set<() => void>()
  private snapshot: RoomSnapshot = INITIAL_SNAPSHOT
  private emitTimer: Timer | null = null

  constructor(options: { roomId: string; serverUrl: string; file?: File | null }) {
    this.roomId = options.roomId
    this.serverUrl = options.serverUrl.replace(/^ws/, 'http')
    this.file = options.file ?? null
    if (this.file) this.meta = makeFileMeta(this.file)
  }

  // ---------------------------------------------------------------- public

  start(): void {
    if (this.socket || this.destroyed) return
    const socket = io(this.serverUrl, {
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
    })
    this.socket = socket
    this.watchSlowServer()

    socket.on('connect', () => this.join(socket))
    socket.on('disconnect', () => {
      this.joined = false
      if (this.server === 'replaced') return
      this.server = this.everOnline ? 'reconnecting' : 'connecting'
      this.watchSlowServer()
      this.touch()
    })
    socket.on('replaced', () => {
      this.server = 'replaced'
      this.stopSlowWatch()
      this.closeAllLinks()
      this.touch()
    })
    socket.on('room-state', (state: { peers: RoomPeer[] }) => {
      if (this.joined) this.applyState(state.peers)
    })
    socket.on('signal', (message: { from: string; data: SignalData }) => {
      if (this.joined && message && message.data) this.onSignal(message.from, message.data)
    })
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.stopSlowWatch()
    if (this.emitTimer) clearTimeout(this.emitTimer)
    if (this.giveUpTimer) clearTimeout(this.giveUpTimer)
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer)
    this.outgoing.forEach(stopSending)
    this.closeAllLinks()
    this.socket?.disconnect()
    this.socket = null
    if (this.savedUrl) URL.revokeObjectURL(this.savedUrl)
    this.listeners.clear()
  }

  /** Leave for good: the room forgets this person now instead of after the grace period. */
  leave(): void {
    this.socket?.emit('leave')
    if (this.role === 'host') forgetHostToken(this.roomId)
    clearPendingFile(this.roomId)
    this.destroy()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot(): RoomSnapshot {
    return this.snapshot
  }

  /** Host: share this file with everyone in the room (replaces any current file). */
  shareFile(file: File): void {
    this.file = file
    this.meta = makeFileMeta(file)
    this.error = null
    setPendingFile(this.roomId, file)
    this.outgoing.forEach(stopSending)
    this.outgoing.clear()
    this.links.forEach((link) => this.send(link, { type: 'file', file: this.meta }))
    this.touch()
  }

  /** Receiver: start (or restart) downloading the offered file. */
  acceptFile(): void {
    if (this.role !== 'receiver' || !this.meta) return
    this.resetDownload()
    this.assembler = new ChunkAssembler(this.meta)
    this.assembler.stream = this.lastStream
    if (this.assembler.complete) {
      this.finishDownload()
      return
    }
    this.downloadStatus = 'paused'
    const link = this.hostLink()
    if (link && link.status === 'connected') this.requestChunks(link)
    this.touch()
  }

  /** Receiver: stop the download and discard what was received. */
  cancelDownload(): void {
    const link = this.hostLink()
    if (link) this.send(link, { type: 'cancel' })
    this.resetDownload()
    this.touch()
  }

  /** Receiver: save the finished file again. */
  saveFile(): void {
    if (!this.savedUrl || !this.meta) return
    const anchor = document.createElement('a')
    anchor.href = this.savedUrl
    anchor.download = this.meta.name
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }

  /** Try connecting again after "couldn't connect". */
  retry(peerId?: string): void {
    if (this.role === 'host') {
      const targets = peerId ? [peerId] : [...this.links.keys()]
      for (const id of targets) {
        const peer = this.peers.find((p) => p.peerId === id)
        if (!peer) continue
        this.attempts.delete(id)
        this.openLink(peer)
      }
    } else {
      this.gaveUp = false
      const host = this.hostPeer()
      if (host) this.signal(host.peerId, { kind: 'reconnect', connId: '' })
      this.watchReceiverLink()
    }
    this.touch()
  }

  // ------------------------------------------------------------- signaling

  private join(socket: Socket): void {
    const claimHost = shouldClaimHost(this.roomId)
    socket.emit(
      'join',
      {
        roomId: this.roomId,
        peerId: this.selfId,
        peerKey: getPeerKey(),
        sessionId: getSessionId(),
        hostToken: claimHost ? getHostToken(this.roomId) : null,
        claimHost,
      },
      (ack: {
        ok: boolean
        error?: string
        role?: 'host' | 'receiver'
        state?: { peers: RoomPeer[] }
        iceServers?: RTCIceServer[]
        hasTurn?: boolean
      }) => {
        if (this.destroyed || this.socket !== socket || !socket.connected) return
        if (!ack || !ack.ok || !ack.role) {
          if (ack?.error === 'identity-taken') {
            // Someone else is using this tab's id in the room. Take a new one.
            if (this.identityResets < 1) {
              this.identityResets += 1
              resetPeerIdentity()
              this.selfId = getPeerId()
              this.join(socket)
              return
            }
            this.error = 'Could not join the room. Reload the page to try again.'
          } else {
            this.error = ack?.error || 'Could not join the room'
          }
          this.touch()
          return
        }

        if (this.role && this.role !== ack.role) {
          // The seat changed while we were away; old connections no longer apply.
          this.closeAllLinks()
          this.outgoing.forEach(stopSending)
          this.outgoing.clear()
        }
        if (ack.role === 'receiver' && this.file) {
          this.file = null
          this.meta = null
          clearPendingFile(this.roomId)
        }
        this.role = ack.role
        rememberRole(this.roomId, ack.role)
        if (ack.iceServers && ack.iceServers.length > 0) this.iceServers = ack.iceServers
        this.hasTurn = Boolean(ack.hasTurn)
        this.joined = true
        this.everOnline = true
        this.server = 'online'
        this.error = null
        this.stopSlowWatch()
        this.applyState(ack.state?.peers ?? [])

        // Anything that broke while signaling was down can be repaired now.
        if (this.role === 'host') {
          for (const link of [...this.links.values()]) {
            if (link.status === 'connected') continue
            if (link.status === 'failed') {
              // Attempts made while we could not reach the server never had a chance.
              const peer = this.peers.find((p) => p.peerId === link.peerId && p.online)
              if (peer) {
                this.attempts.delete(link.peerId)
                this.openLink(peer)
              }
            } else if (!link.timer) {
              this.recover(link)
            }
          }
        }
        this.touch()
      }
    )
  }

  private signal(to: string, data: SignalData): void {
    if (!this.joined || !this.socket) return
    this.socket.emit('signal', { to, data })
  }

  private applyState(all: RoomPeer[]): void {
    this.peers = all.filter((peer) => peer.peerId !== this.selfId)

    if (this.role === 'host') {
      const receivers = this.peers.filter((peer) => peer.role === 'receiver')

      for (const [peerId, link] of [...this.links]) {
        if (this.isStale(link)) {
          this.closeLink(link)
          this.links.delete(peerId)
          this.attempts.delete(peerId)
        }
      }
      // Forget unfinished transfers of people who are gone. Finished ones stay
      // on the list so the sender can still see they were delivered.
      for (const [peerId, out] of [...this.outgoing]) {
        if (out.status === 'complete') continue
        if (!this.links.has(peerId) && !receivers.some((peer) => peer.peerId === peerId)) {
          stopSending(out)
          this.outgoing.delete(peerId)
        }
      }
      for (const peerId of [...this.seenOnline.keys()]) {
        if (!receivers.some((peer) => peer.peerId === peerId)) this.seenOnline.delete(peerId)
      }

      for (const peer of receivers) {
        const out = this.outgoing.get(peer.peerId)
        if (out && out.session !== peer.sessionId && out.status !== 'complete') {
          // They reloaded the page, so what they had downloaded is gone.
          stopSending(out)
          this.outgoing.delete(peer.peerId)
        }
        const cameBack = peer.online && this.seenOnline.get(peer.peerId) === false
        this.seenOnline.set(peer.peerId, peer.online)
        if (!peer.online) continue
        const link = this.links.get(peer.peerId)
        if (!link || link.remoteSession !== peer.sessionId) {
          // New person, or they reloaded the page: their old connection is gone.
          this.attempts.delete(peer.peerId)
          this.openLink(peer)
        } else if (cameBack && link.status !== 'connected') {
          // They were unreachable and are back: earlier attempts (possibly all
          // of them) went nowhere, so start counting again.
          this.attempts.delete(peer.peerId)
          this.openLink(peer)
        } else if (link.status !== 'connected' && link.status !== 'failed' && !link.timer) {
          this.recover(link)
        }
      }
    } else if (this.role === 'receiver') {
      for (const [peerId, link] of [...this.links]) {
        if (this.isStale(link)) {
          // The sender left or reloaded; wait for a fresh offer.
          this.closeLink(link)
          this.links.delete(peerId)
        }
      }
      this.watchReceiverLink()
    }
    this.touch()
  }

  private onSignal(from: string, data: SignalData): void {
    if (this.role === 'host') {
      if (data.kind === 'reconnect') {
        const peer = this.peers.find((p) => p.peerId === from && p.role === 'receiver')
        const link = this.links.get(from)
        const honored = honorsReconnect({
          link: link ? { connId: link.connId, status: link.status, closed: link.closed } : null,
          requestConnId: data.connId,
        })
        if (peer && peer.online && honored) {
          this.attempts.delete(from)
          this.openLink(peer)
        }
        return
      }
      const link = this.links.get(from)
      if (!link || link.closed || link.connId !== data.connId) return
      if (data.kind === 'answer') {
        this.enqueue(link, async () => {
          await link.pc.setRemoteDescription(data.sdp)
          await this.flushCandidates(link)
        })
      } else if (data.kind === 'candidate') {
        this.addCandidate(link, data.candidate)
      }
      return
    }

    if (this.role !== 'receiver') return
    const host = this.hostPeer()
    if (!host || host.peerId !== from) return

    if (data.kind === 'offer') {
      let link = this.links.get(from)
      if (!link || link.closed || link.connId !== data.connId) {
        if (link) this.closeLink(link)
        link = this.createLink(from, data.connId, host.sessionId)
      }
      const target = link
      this.enqueue(target, async () => {
        await target.pc.setRemoteDescription(data.sdp)
        await this.flushCandidates(target)
        const answer = await target.pc.createAnswer()
        await target.pc.setLocalDescription(answer)
        this.signal(from, {
          kind: 'answer',
          connId: target.connId,
          sdp: { type: answer.type, sdp: answer.sdp },
        })
      })
      this.touch()
    } else if (data.kind === 'candidate') {
      const link = this.links.get(from)
      if (link && !link.closed && link.connId === data.connId) {
        this.addCandidate(link, data.candidate)
      }
    }
  }

  // ----------------------------------------------------------- connections

  private createLink(peerId: string, connId: string, remoteSession: string): Link {
    let pc: RTCPeerConnection
    try {
      pc = new RTCPeerConnection({
        iceServers: this.iceServers,
        iceTransportPolicy: this.forceRelay ? 'relay' : 'all',
      })
    } catch {
      // The browser rejected the server list (a malformed relay address).
      // Direct connections can still work, so carry on without a relay.
      this.iceServers = FALLBACK_ICE
      this.hasTurn = false
      pc = new RTCPeerConnection({ iceServers: FALLBACK_ICE })
    }
    const link: Link = {
      peerId,
      connId,
      remoteSession,
      pc,
      dc: null,
      status: 'connecting',
      route: null,
      everConnected: false,
      restarts: 0,
      candidates: [],
      chain: Promise.resolve(),
      timer: null,
      closed: false,
    }
    this.links.set(peerId, link)

    pc.onicecandidate = (event) => {
      if (event.candidate && !link.closed) {
        this.signal(peerId, {
          kind: 'candidate',
          connId,
          candidate: event.candidate.toJSON(),
        })
      }
    }
    pc.onconnectionstatechange = () => this.onPeerState(link)
    pc.ondatachannel = (event) => this.wireChannel(link, event.channel)
    return link
  }

  /** Host: make a brand-new connection to a receiver. */
  private openLink(peer: RoomPeer): void {
    const previous = this.links.get(peer.peerId)
    const wasConnected = Boolean(previous?.everConnected)
    if (previous) this.closeLink(previous)

    const link = this.createLink(peer.peerId, randomId(12), peer.sessionId)
    if (wasConnected) link.status = 'reconnecting'
    this.wireChannel(link, link.pc.createDataChannel('file', { ordered: true }))

    this.enqueue(link, async () => {
      const offer = await link.pc.createOffer()
      await link.pc.setLocalDescription(offer)
      this.signal(peer.peerId, {
        kind: 'offer',
        connId: link.connId,
        sdp: { type: offer.type, sdp: offer.sdp },
      })
    })
    this.arm(link, CONNECT_TIMEOUT_MS, () => this.recover(link))
    this.touch()
  }

  private wireChannel(link: Link, channel: RTCDataChannel): void {
    channel.binaryType = 'arraybuffer'
    channel.bufferedAmountLowThreshold = LOW_WATER
    link.dc = channel

    channel.onopen = () => {
      if (link.closed) return
      this.markConnected(link)
      if (this.role === 'host') this.send(link, { type: 'file', file: this.meta })
    }
    channel.onmessage = (event) => {
      if (link.closed) return
      if (typeof event.data === 'string') {
        const message = parseControl(event.data)
        if (message) this.onControl(link, message)
      } else if (event.data instanceof ArrayBuffer) {
        this.onFrame(link, event.data)
      }
    }
    channel.onclose = () => {
      if (link.closed || link.dc !== channel) return
      this.pauseTransfers(link.peerId)
      this.recover(link)
    }
    if (channel.readyState === 'open') channel.onopen?.(new Event('open'))
  }

  private onPeerState(link: Link): void {
    if (link.closed) return
    const state = link.pc.connectionState
    if (state === 'connected') {
      if (link.dc?.readyState === 'open') this.markConnected(link)
    } else if (state === 'disconnected') {
      if (link.status === 'connected') {
        link.status = 'reconnecting'
        this.arm(link, DISCONNECT_GRACE_MS, () => this.recover(link))
        if (this.role === 'receiver') this.watchReceiverLink()
        this.touch()
      }
    } else if (state === 'failed') {
      this.recover(link)
    }
  }

  private markConnected(link: Link): void {
    this.disarm(link)
    link.status = 'connected'
    link.everConnected = true
    link.restarts = 0
    this.attempts.delete(link.peerId)
    if (this.role === 'receiver') {
      this.gaveUp = false
      this.watchReceiverLink()
    }
    this.detectRoute(link)
    this.touch()
  }

  /**
   * A connection is not healthy. The host repairs it: one ICE restart if the
   * channel is still alive, otherwise a new connection, up to MAX_ATTEMPTS.
   * The receiver never offers; it waits, then asks the host for a new one.
   */
  private recover(link: Link): void {
    if (link.closed || this.destroyed) return
    this.disarm(link)
    if (link.status !== 'failed') {
      link.status = link.everConnected ? 'reconnecting' : 'connecting'
    }

    if (this.role === 'receiver') {
      this.arm(link, RECEIVER_NUDGE_MS, () => {
        this.signal(link.peerId, { kind: 'reconnect', connId: link.connId })
        this.recover(link)
      })
      this.watchReceiverLink()
      this.touch()
      return
    }

    const peer = this.peers.find((p) => p.peerId === link.peerId)
    if (!this.joined || !peer || !peer.online) {
      // Nothing can be negotiated right now; applyState / join will come back here.
      this.touch()
      return
    }

    const channelAlive = link.dc?.readyState === 'open'
    if (
      link.everConnected &&
      channelAlive &&
      link.restarts < 1 &&
      link.pc.signalingState === 'stable'
    ) {
      link.restarts += 1
      this.enqueue(link, async () => {
        const offer = await link.pc.createOffer({ iceRestart: true })
        await link.pc.setLocalDescription(offer)
        this.signal(link.peerId, {
          kind: 'offer',
          connId: link.connId,
          sdp: { type: offer.type, sdp: offer.sdp },
        })
      })
      this.arm(link, RESTART_TIMEOUT_MS, () => this.recover(link))
      this.touch()
      return
    }

    const attempt = (this.attempts.get(link.peerId) ?? 0) + 1
    this.attempts.set(link.peerId, attempt)
    if (attempt >= MAX_ATTEMPTS) {
      this.closeLink(link)
      link.status = 'failed'
      this.touch()
      return
    }
    this.openLink(peer)
  }

  private closeLink(link: Link): void {
    if (link.closed) return
    link.closed = true
    this.disarm(link)
    this.pauseTransfers(link.peerId)
    link.pc.onicecandidate = null
    link.pc.onconnectionstatechange = null
    link.pc.ondatachannel = null
    try {
      link.dc?.close()
    } catch {
      // already closed
    }
    try {
      link.pc.close()
    } catch {
      // already closed
    }
    link.status = 'idle'
    link.route = null
  }

  private closeAllLinks(): void {
    this.links.forEach((link) => this.closeLink(link))
    this.links.clear()
  }

  private enqueue(link: Link, work: () => Promise<void>): void {
    link.chain = link.chain
      .then(() => (link.closed ? undefined : work()))
      .catch((error) => {
        if (!link.closed) console.warn('[hikari] negotiation step failed:', error)
      })
  }

  private addCandidate(link: Link, candidate: RTCIceCandidateInit): void {
    this.enqueue(link, async () => {
      if (!link.pc.remoteDescription) {
        link.candidates.push(candidate)
        return
      }
      await link.pc.addIceCandidate(candidate).catch(() => undefined)
    })
  }

  private async flushCandidates(link: Link): Promise<void> {
    const queued = link.candidates
    link.candidates = []
    for (const candidate of queued) {
      await link.pc.addIceCandidate(candidate).catch(() => undefined)
    }
  }

  private arm(link: Link, ms: number, onTimeout: () => void): void {
    this.disarm(link)
    link.timer = setTimeout(() => {
      link.timer = null
      if (!link.closed && link.status !== 'connected') onTimeout()
    }, ms)
  }

  private disarm(link: Link): void {
    if (link.timer) clearTimeout(link.timer)
    link.timer = null
  }

  private async detectRoute(link: Link): Promise<void> {
    try {
      const stats = await link.pc.getStats()
      let pair: any = null
      stats.forEach((report: any) => {
        if (report.type === 'transport' && report.selectedCandidatePairId) {
          pair = stats.get(report.selectedCandidatePairId) ?? pair
        }
      })
      if (!pair) {
        stats.forEach((report: any) => {
          if (
            report.type === 'candidate-pair' &&
            (report.selected || (report.nominated && report.state === 'succeeded'))
          ) {
            pair = report
          }
        })
      }
      if (!pair || link.closed) return
      const local: any = stats.get(pair.localCandidateId)
      const remote: any = stats.get(pair.remoteCandidateId)
      link.route =
        local?.candidateType === 'relay' || remote?.candidateType === 'relay'
          ? 'relayed'
          : 'direct'
      this.touch()
    } catch {
      // The route label is informational only.
    }
  }

  private hostPeer(): RoomPeer | undefined {
    return this.peers.find((peer) => peer.role === 'host')
  }

  /** Receiver: the connection to the sender. A receiver never holds more than one. */
  private hostLink(): Link | undefined {
    const host = this.hostPeer()
    if (host) return this.links.get(host.peerId)
    // The server may not list the sender for a moment (it restarted) while
    // the direct connection is still up.
    for (const link of this.links.values()) if (link.status === 'connected') return link
    return undefined
  }

  private isStale(link: Link): boolean {
    if (!this.role) return true
    return linkIsStale({
      role: this.role,
      link: {
        peerId: link.peerId,
        remoteSession: link.remoteSession,
        connected: link.status === 'connected',
      },
      peers: this.peers,
    })
  }

  /** Receiver: show "couldn't connect" if the sender is here but no connection forms. */
  private watchReceiverLink(): void {
    const host = this.hostPeer()

    // With no connection object at all nothing else would ask the sender for
    // one (its offer may have been lost, or it gave up while we were away).
    const stranded =
      this.role === 'receiver' && this.joined && Boolean(host && host.online) && !this.hostLink()
    if (stranded && !this.nudgeTimer) {
      this.nudgeTimer = setTimeout(() => {
        this.nudgeTimer = null
        const sender = this.hostPeer()
        if (this.joined && sender && sender.online && !this.hostLink()) {
          this.signal(sender.peerId, { kind: 'reconnect', connId: '' })
        }
        this.watchReceiverLink()
      }, RECEIVER_NUDGE_MS)
    } else if (!stranded && this.nudgeTimer) {
      clearTimeout(this.nudgeTimer)
      this.nudgeTimer = null
    }

    const waiting =
      Boolean(host && host.online) && this.hostLink()?.status !== 'connected' && !this.gaveUp
    if (!waiting) {
      if (this.giveUpTimer) clearTimeout(this.giveUpTimer)
      this.giveUpTimer = null
      return
    }
    if (this.giveUpTimer) return
    this.giveUpTimer = setTimeout(() => {
      this.giveUpTimer = null
      if (this.hostLink()?.status !== 'connected') {
        this.gaveUp = true
        this.touch()
      }
    }, RECEIVER_GIVE_UP_MS)
  }

  // -------------------------------------------------------------- transfer

  private send(link: Link, message: ControlMessage): void {
    if (link.closed || link.dc?.readyState !== 'open') return
    try {
      link.dc.send(JSON.stringify(message))
    } catch {
      // The channel is going away; recovery will re-sync state.
    }
  }

  private pauseTransfers(peerId: string): void {
    if (this.role === 'host') {
      const out = this.outgoing.get(peerId)
      if (out && out.status === 'active') {
        stopSending(out)
        out.status = 'paused'
      }
    } else if (this.downloadStatus === 'active') {
      this.downloadStatus = 'paused'
    }
  }

  private onControl(link: Link, message: ControlMessage): void {
    if (this.role === 'host') this.onHostControl(link, message)
    else if (this.role === 'receiver') this.onReceiverControl(link, message)
    this.touch()
  }

  private onHostControl(link: Link, message: ControlMessage): void {
    const meta = this.meta
    const file = this.file

    if (message.type === 'request') {
      if (!meta || !file || message.fileId !== meta.id || message.start > meta.totalChunks) {
        this.send(link, { type: 'file', file: meta })
        return
      }
      let out = this.outgoing.get(link.peerId)
      if (!out) {
        out = newOutgoing()
        this.outgoing.set(link.peerId, out)
      }
      stopSending(out)
      out.session = link.remoteSession
      const run = out.run
      const transfer = out
      const channel = link.dc
      if (!channel) return
      transfer.status = 'active'
      transfer.stream = message.stream
      transfer.acked = Math.min(meta.size, message.start * meta.chunkSize)
      transfer.meter.reset()
      const flow = new FlowWindow(transfer.acked)
      transfer.flow = flow

      sendChunks({
        source: file,
        meta,
        channel,
        stream: message.stream,
        start: message.start,
        isCancelled: () => transfer.run !== run || link.closed,
        flow,
      }).then((result) => {
        if (transfer.run !== run) return
        if (result === 'closed') {
          transfer.status = 'paused'
        } else if (result === 'read-error') {
          transfer.status = 'paused'
          this.error = 'The file can no longer be read. Choose it again to keep sharing.'
        }
        this.touch()
      })
      return
    }

    const out = this.outgoing.get(link.peerId)
    if (message.type === 'ack') {
      if (out && out.stream === message.stream && meta) {
        out.acked = Math.min(meta.size, message.bytes)
        out.meter.add(out.acked, now())
        out.flow?.ack(message.bytes)
      }
    } else if (message.type === 'complete') {
      if (meta && message.fileId === meta.id) {
        const done = out ?? newOutgoing()
        stopSending(done)
        done.status = 'complete'
        done.acked = meta.size
        done.session = link.remoteSession
        this.outgoing.set(link.peerId, done)
      }
    } else if (message.type === 'cancel') {
      if (out) {
        stopSending(out)
        out.status = 'idle'
        out.acked = 0
      }
    }
  }

  private onReceiverControl(link: Link, message: ControlMessage): void {
    if (message.type !== 'file') return

    const action = decideOffer({
      current: this.meta,
      offered: message.file,
      status: this.downloadStatus,
    })
    this.senderHasFile = message.file !== null

    switch (action) {
      case 'clear':
        this.meta = null
        this.resetDownload()
        break
      case 'hold':
        // Keep what we have; the sender has to pick the file again first.
        if (this.downloadStatus === 'active') this.downloadStatus = 'paused'
        break
      case 'replace':
        this.resetDownload()
        this.meta = message.file
        break
      case 'show':
        this.meta = message.file
        break
      case 'confirm':
        this.send(link, { type: 'complete', fileId: message.file!.id })
        break
      case 'resume':
        // Same file as before the connection dropped: carry on where we stopped.
        if (this.assembler) this.requestChunks(link)
        else this.resetDownload()
        break
    }
    this.touch()
  }

  private requestChunks(link: Link): void {
    if (!this.assembler || !this.meta) return
    const stream = this.assembler.restart()
    this.lastStream = stream
    this.downloadStatus = 'active'
    this.send(link, {
      type: 'request',
      fileId: this.meta.id,
      stream,
      start: this.assembler.nextIndex,
    })
  }

  private onFrame(link: Link, data: ArrayBuffer): void {
    if (this.role !== 'receiver' || !this.assembler) return
    const frame = decodeChunk(data)
    if (!frame) return

    const result = this.assembler.accept(frame)
    if (result === 'ignored') return
    if (result === 'resync') {
      this.requestChunks(link)
      this.touch()
      return
    }

    const at = now()
    this.downloadMeter.add(this.assembler.bytes, at)
    if (result === 'complete') {
      this.send(link, { type: 'ack', stream: frame.stream, bytes: this.assembler.bytes })
      this.finishDownload()
      return
    }
    this.send(link, { type: 'ack', stream: frame.stream, bytes: this.assembler.bytes })
    this.touch()
  }

  private finishDownload(): void {
    if (!this.assembler || !this.meta) return
    const blob = this.assembler.toBlob()
    this.assembler = null
    if (this.savedUrl) URL.revokeObjectURL(this.savedUrl)
    this.savedUrl = URL.createObjectURL(blob)
    this.downloadStatus = 'complete'
    const link = this.hostLink()
    if (link) this.send(link, { type: 'complete', fileId: this.meta.id })
    this.saveFile()
    this.touch()
  }

  private resetDownload(): void {
    this.assembler = null
    this.downloadStatus = 'idle'
    this.downloadMeter.reset()
    if (this.savedUrl) URL.revokeObjectURL(this.savedUrl)
    this.savedUrl = null
  }

  // -------------------------------------------------------------- snapshot

  private watchSlowServer(): void {
    if (this.slowTimer) return
    this.slowTimer = setTimeout(() => {
      this.slowTimer = null
      if (this.server !== 'online' && this.server !== 'replaced') {
        this.serverSlow = true
        this.touch()
      }
    }, SERVER_SLOW_MS)
  }

  private stopSlowWatch(): void {
    if (this.slowTimer) clearTimeout(this.slowTimer)
    this.slowTimer = null
    this.serverSlow = false
  }

  private touch(): void {
    if (this.destroyed || this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      if (this.destroyed) return
      this.snapshot = this.buildSnapshot()
      this.listeners.forEach((listener) => listener())
    }, EMIT_INTERVAL_MS)
  }

  private buildSnapshot(): RoomSnapshot {
    const total = this.meta?.size ?? 0
    const host = this.hostPeer()
    const hostLink = this.hostLink()

    const listed = this.peers.filter((peer) => peer.role === 'receiver')
    if (this.role === 'host') {
      // Still connected but not (yet) listed again by a server that restarted.
      for (const link of this.links.values()) {
        if (link.status === 'connected' && !listed.some((peer) => peer.peerId === link.peerId)) {
          listed.push({ peerId: link.peerId, sessionId: link.remoteSession, role: 'receiver', online: true })
        }
      }
    }

    // Delivered, then left: keep them on the list.
    const left = new Set<string>()
    if (this.role === 'host') {
      for (const [peerId, out] of this.outgoing) {
        if (out.status === 'complete' && !listed.some((peer) => peer.peerId === peerId)) {
          listed.push({ peerId, sessionId: out.session, role: 'receiver', online: false })
          left.add(peerId)
        }
      }
    }

    const receivers: ReceiverView[] =
      this.role !== 'host'
        ? []
        : listed
            .map((peer) => {
              const link = this.links.get(peer.peerId)
              const out = this.outgoing.get(peer.peerId)
              let status: LinkStatus = link ? link.status : peer.online ? 'connecting' : 'idle'
              if (!peer.online && status !== 'connected') status = 'reconnecting'
              if (left.has(peer.peerId)) status = 'idle'
              const bytes = out?.acked ?? 0
              const active = out?.status === 'active' && status === 'connected'
              return {
                peerId: peer.peerId,
                online: peer.online,
                link: status,
                route: link?.route ?? null,
                left: left.has(peer.peerId),
                transfer: {
                  status: out?.status ?? 'idle',
                  bytes,
                  total,
                  speed: active ? out!.meter.bytesPerSecond : 0,
                  eta: active ? out!.meter.eta(total - bytes) : null,
                },
              }
            })

    let link: LinkStatus = 'idle'
    if (this.role === 'receiver' && (host || hostLink)) {
      if (hostLink) link = hostLink.status
      else link = host!.online ? 'connecting' : 'reconnecting'
      if (this.gaveUp && link !== 'connected') link = 'failed'
    }

    const downloadBytes =
      this.downloadStatus === 'complete' ? total : this.assembler?.bytes ?? 0
    const downloading = this.downloadStatus === 'active' && link === 'connected'

    return {
      server: this.server,
      serverSlow: this.serverSlow,
      hasTurn: this.hasTurn,
      role: this.role,
      file: this.meta,
      receivers,
      hostPresent: Boolean(host) || hostLink?.status === 'connected',
      link,
      route: hostLink?.route ?? null,
      download: {
        status: this.downloadStatus,
        bytes: downloadBytes,
        total,
        speed: downloading ? this.downloadMeter.bytesPerSecond : 0,
        eta: downloading ? this.downloadMeter.eta(total - downloadBytes) : null,
        savedUrl: this.savedUrl,
      },
      senderHasFile: this.senderHasFile,
      error: this.error,
    }
  }
}
