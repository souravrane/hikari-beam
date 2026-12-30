'use client'

import { useEffect, useState } from 'react'
import { isValidRoomId } from './identity.ts'
import { getPendingFile } from './pending-file.ts'
import { INITIAL_SNAPSHOT, RoomClient } from './room-client.ts'
import type { RoomSnapshot } from './room-client.ts'

const SERVER_URL = process.env.NEXT_PUBLIC_SIGNALING_SERVER || 'http://localhost:3001'

/** Connect to a room for as long as the component is mounted. */
export function useRoom(roomId: string): { state: RoomSnapshot; client: RoomClient | null } {
  const [client, setClient] = useState<RoomClient | null>(null)
  const [state, setState] = useState<RoomSnapshot>(INITIAL_SNAPSHOT)

  useEffect(() => {
    if (!isValidRoomId(roomId)) return

    const room = new RoomClient({
      roomId,
      serverUrl: SERVER_URL,
      file: getPendingFile(roomId),
    })
    setClient(room)
    setState(room.getSnapshot())
    const unsubscribe = room.subscribe(() => setState(room.getSnapshot()))
    room.start()

    return () => {
      unsubscribe()
      room.destroy()
      setClient(null)
    }
  }, [roomId])

  return { state, client }
}
