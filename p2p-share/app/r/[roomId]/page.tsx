'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { SignOut, WarningCircle } from '@phosphor-icons/react'
import ReceiverView from '@/components/ReceiverView'
import SenderView from '@/components/SenderView'
import StatusLine from '@/components/StatusLine'
import { isValidRoomId } from '@/identity'
import { useRoom } from '@/use-room'

function RoomSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden>
      <div className="card flex items-center gap-3">
        <div className="skeleton h-12 w-12" />
        <div className="flex flex-1 flex-col gap-2">
          <div className="skeleton h-4 w-2/3" />
          <div className="skeleton h-3 w-1/4" />
        </div>
      </div>
      <div className="card flex flex-col gap-3">
        <div className="skeleton h-4 w-1/3" />
        <div className="skeleton h-10 w-full" />
      </div>
    </div>
  )
}

export default function RoomPage() {
  const params = useParams()
  const router = useRouter()
  const roomId = String(params.roomId ?? '')
  const valid = isValidRoomId(roomId)
  const { state, client } = useRoom(valid ? roomId : '')

  if (!valid) {
    return (
      <div className="mx-auto flex max-w-[680px] flex-col items-center gap-4 pt-16 text-center">
        <h1 className="heading-3 hero-gradient">That room code is not valid</h1>
        <p className="body-3 text-muted">
          Room codes are 8 lowercase letters or numbers. Check the link and try again.
        </p>
        <Link href="/" className="btn btn-primary">
          Go to the start page
        </Link>
      </div>
    )
  }

  const leave = () => {
    client?.leave()
    router.push('/')
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 flex-col">
            <p className="caption-4 text-muted">
              {state.role === 'host' ? 'You are sending' : state.role === 'receiver' ? 'You are receiving' : 'Room'}
            </p>
            <h1 className="heading-5 truncate tabular-nums">{roomId}</h1>
          </div>
          <button type="button" className="btn btn-sm btn-quiet" onClick={leave}>
            <SignOut size={16} aria-hidden />
            {state.role === 'host' ? 'Stop sharing' : 'Leave'}
          </button>
        </div>
        <StatusLine state={state} />
      </header>

      {state.error && (
        <p className="card caption-1 flex items-start gap-2 text-danger" role="alert">
          <WarningCircle size={20} className="shrink-0" aria-hidden />
          {state.error}
        </p>
      )}

      {!client || state.role === null ? (
        <RoomSkeleton />
      ) : state.role === 'host' ? (
        <SenderView roomId={roomId} state={state} client={client} />
      ) : (
        <ReceiverView state={state} client={client} />
      )}
    </div>
  )
}
