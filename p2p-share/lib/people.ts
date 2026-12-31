import { formatBytes, formatSpeed, formatTimeLeft } from './format.ts'

interface PersonStatus {
  link: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed'
  /** No longer in the room; listed because their transfer finished. */
  left: boolean
  transfer: {
    status: 'idle' | 'active' | 'paused' | 'complete'
    bytes: number
    total: number
    speed: number
    eta: number | null
  }
}

/** The one line the sender sees under a receiver's name. */
export function describeReceiver(person: PersonStatus, hasFile: boolean): string {
  const { link, transfer } = person
  // A finished transfer stays finished: people close the tab once the file is saved.
  if (transfer.status === 'complete') {
    return person.left ? 'Delivered. They have left the room.' : 'Delivered'
  }
  if (link === 'failed') return "Couldn't connect"
  if (link === 'reconnecting') {
    return transfer.status === 'active' || transfer.status === 'paused'
      ? 'Reconnecting. The transfer will carry on from where it stopped.'
      : 'Reconnecting'
  }
  if (link !== 'connected') return 'Connecting'
  if (transfer.status === 'paused') return 'Paused'
  if (transfer.status === 'active') {
    const parts = [`${formatBytes(transfer.bytes)} of ${formatBytes(transfer.total)}`]
    if (transfer.speed > 0) parts.push(formatSpeed(transfer.speed))
    const left = formatTimeLeft(transfer.eta)
    if (left) parts.push(left)
    return parts.join(' · ')
  }
  return hasFile ? 'Connected. Waiting for them to press Download.' : 'Connected'
}
