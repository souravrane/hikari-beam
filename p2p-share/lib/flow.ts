import { FLOW_INITIAL, FLOW_MAX, FLOW_STEP } from './protocol.ts'

/**
 * Limits how far the sender may run ahead of what the receiver has confirmed.
 *
 * A data channel accepts megabytes at once and the browser then sends them
 * as fast as it can. Between two fast machines (measured between two tabs on
 * one computer) that opening burst overflows the sender's own network socket:
 * packets are discarded before they leave, and the browser repairs them one
 * retransmit timeout at a time, which stalled a transfer for about 7 seconds.
 * Keeping the amount of unconfirmed data small at first, and widening it a
 * little with every acknowledgement, keeps that burst and the stall small.
 */
export class FlowWindow {
  closed = false
  private acked: number
  private size: number
  private readonly step: number
  private readonly max: number
  private waiters: Array<() => void> = []

  constructor(
    startBytes: number,
    options: { initial?: number; step?: number; max?: number } = {}
  ) {
    this.acked = startBytes
    this.size = options.initial ?? FLOW_INITIAL
    this.step = options.step ?? FLOW_STEP
    this.max = options.max ?? FLOW_MAX
  }

  /** Bytes that may still be sent, given how many have been sent so far. */
  room(sentBytes: number): number {
    return Math.max(0, this.acked + this.size - sentBytes)
  }

  /** The receiver confirmed it has everything up to `bytes`. */
  ack(bytes: number): void {
    if (bytes <= this.acked) return
    this.acked = bytes
    this.size = Math.min(this.max, this.size + this.step)
    this.wake()
  }

  /** Resolves on the next acknowledgement, or when the window is closed. */
  wait(): Promise<void> {
    if (this.closed) return Promise.resolve()
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  /** Release anyone waiting; the transfer this window belongs to is over. */
  close(): void {
    this.closed = true
    this.wake()
  }

  private wake() {
    const waiters = this.waiters
    this.waiters = []
    waiters.forEach((resolve) => resolve())
  }
}
