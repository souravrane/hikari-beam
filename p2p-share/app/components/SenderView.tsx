'use client'

import { useRef } from 'react'
import type { RoomClient, RoomSnapshot } from '@/room-client'
import DropZone from './DropZone'
import FileCard from './FileCard'
import PeopleList from './PeopleList'
import ShareLink from './ShareLink'

interface SenderViewProps {
  roomId: string
  state: RoomSnapshot
  client: RoomClient
}

export default function SenderView({ roomId, state, client }: SenderViewProps) {
  const input = useRef<HTMLInputElement>(null)
  const delivering = state.receivers.some((person) => person.transfer.status === 'active')

  return (
    <div className="flex flex-col gap-4">
      {state.file ? (
        <FileCard
          name={state.file.name}
          size={state.file.size}
          action={
            <>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                onClick={() => input.current?.click()}
              >
                Change file
              </button>
              <input
                ref={input}
                type="file"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) client.shareFile(file)
                }}
              />
            </>
          }
        >
          <p className="caption-2 text-muted">
            {delivering
              ? 'Sending now. Keep this tab open until everyone shows Delivered.'
              : 'Ready to send. The file stays on your device until someone downloads it.'}
          </p>
        </FileCard>
      ) : (
        <DropZone
          title="Choose the file to share"
          hint="After a reload the browser needs you to pick the file again. Anyone who was downloading it carries on from where they stopped."
          onFile={(file) => client.shareFile(file)}
        />
      )}

      <ShareLink roomId={roomId} />

      <PeopleList
        people={state.receivers}
        hasFile={Boolean(state.file)}
        hasTurn={state.hasTurn}
        onRetry={(peerId) => client.retry(peerId)}
      />
    </div>
  )
}
