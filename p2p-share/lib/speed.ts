import { Holt } from './eta/Holt.ts'

/** Minimum gap between rate samples, so bursts of chunks don't look like spikes. */
const SAMPLE_WINDOW_MS = 500
/** Below this the transfer is treated as stalled and no time-left is shown. */
const MIN_BYTES_PER_SECOND = 1

/**
 * Smoothed transfer speed from a running byte total, using the project's
 * Holt (level + trend) smoother.
 */
export class SpeedMeter {
  private holt = new Holt({ alpha: 0.4, beta: 0.1 })
  private lastBytes: number | null = null
  private lastAt = 0
  private samples = 0

  add(totalBytes: number, nowMs: number): void {
    if (this.lastBytes === null) {
      this.lastBytes = totalBytes
      this.lastAt = nowMs
      return
    }
    const elapsed = nowMs - this.lastAt
    if (elapsed < SAMPLE_WINDOW_MS) return

    const rate = Math.max(0, totalBytes - this.lastBytes) / (elapsed / 1000)
    this.holt.update(rate)
    this.samples += 1
    this.lastBytes = totalBytes
    this.lastAt = nowMs
  }

  get bytesPerSecond(): number {
    if (this.samples === 0) return 0
    const rate = this.holt.forecast(0)
    return rate >= MIN_BYTES_PER_SECOND ? rate : 0
  }

  /** Seconds left, or null when there is no usable speed yet. */
  eta(remainingBytes: number): number | null {
    const rate = this.bytesPerSecond
    if (rate === 0) return null
    return Math.max(0, remainingBytes) / rate
  }

  reset(): void {
    this.holt = new Holt({ alpha: 0.4, beta: 0.1 })
    this.lastBytes = null
    this.lastAt = 0
    this.samples = 0
  }
}
