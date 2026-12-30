import type { FileMeta } from './protocol.ts'

export type OfferAction = 'show' | 'resume' | 'confirm' | 'replace' | 'hold' | 'clear'

/**
 * What a receiver does when the sender announces which file it is sharing.
 *
 * `offered` is null when the sender has no file at the moment, which is what
 * a sender looks like right after reloading the page: the browser makes them
 * pick the file again. A download that was running must survive that gap, so
 * it is held until the same file comes back.
 */
export function decideOffer(input: {
  current: FileMeta | null
  offered: FileMeta | null
  status: 'idle' | 'active' | 'paused' | 'complete'
}): OfferAction {
  const { current, offered, status } = input

  if (!offered) return current && status !== 'idle' ? 'hold' : 'clear'

  const same =
    current !== null &&
    current.id === offered.id &&
    current.size === offered.size &&
    current.chunkSize === offered.chunkSize
  if (!same) return current ? 'replace' : 'show'

  if (status === 'complete') return 'confirm'
  if (status === 'idle') return 'show'
  return 'resume'
}
