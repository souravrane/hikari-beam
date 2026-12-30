import type { RoomSnapshot } from '@/room-client'

/** One plain sentence about the connection to the signaling server. */
export default function StatusLine({ state }: { state: RoomSnapshot }) {
  let tone = 'bg-success'
  let text = 'Connected to the server'

  if (state.server === 'replaced') {
    tone = 'bg-danger'
    text = 'This room is now open in another tab. Close this one or reload it to take over.'
  } else if (state.server === 'reconnecting') {
    tone = 'bg-accent'
    text = 'Server connection lost. Reconnecting. Transfers already running carry on.'
  } else if (state.server === 'connecting') {
    tone = 'bg-accent'
    text = state.serverSlow
      ? 'Waking the server. The first connection can take up to a minute.'
      : 'Connecting to the server'
  }

  return (
    <p className="caption-2 flex items-start gap-2 text-muted" role="status">
      <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${tone} ${state.server === 'online' ? '' : 'animate-pulse'}`} aria-hidden />
      {text}
    </p>
  )
}
