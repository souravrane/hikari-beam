'use client'

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight } from '@phosphor-icons/react'
import DropZone from './components/DropZone'
import Reveal from './components/Reveal'
import TaglineReveal from './components/TaglineReveal'
import { createHostToken, generateRoomId, isValidRoomId, lastHostedRoom } from '@/identity'
import { setPendingFile } from '@/pending-file'

const STEPS = [
  {
    title: 'Choose a file',
    text: 'It stays on your device. Nothing is uploaded when you pick it.',
  },
  {
    title: 'Share the link',
    text: 'Send the room link, or read out the 8 character code.',
  },
  {
    title: 'Keep the tab open',
    text: 'The file streams to them while both of you are connected.',
  },
]

/** Accepts a bare code or a pasted room link. */
function extractRoomId(input: string): string | null {
  const text = input.trim().toLowerCase()
  const fromLink = text.match(/\/r\/([a-z0-9]{8})(?:[/?#]|$)/)
  if (fromLink) return fromLink[1]
  return isValidRoomId(text) ? text : null
}

export default function HomePage() {
  const router = useRouter()
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState('')
  const [openRoom, setOpenRoom] = useState<string | null>(null)

  useEffect(() => {
    setOpenRoom(lastHostedRoom())
  }, [])

  const startSharing = (file: File) => {
    const roomId = generateRoomId()
    createHostToken(roomId)
    setPendingFile(roomId, file)
    router.push(`/r/${roomId}`)
  }

  const join = (event: FormEvent) => {
    event.preventDefault()
    const roomId = extractRoomId(code)
    if (!roomId) {
      setCodeError('Enter the 8 character code or paste the full room link.')
      return
    }
    router.push(`/r/${roomId}`)
  }

  return (
    <div className="flex flex-col gap-24">
      <section className="mx-auto flex w-full max-w-[680px] flex-col items-center gap-8 pt-8 text-center">
        <div className="flex flex-col items-center gap-4">
          <h1 className="heading-3 sm:heading-2 lg:heading-1 hero-gradient max-w-[680px]">
            Send a file directly
            <br className="hidden sm:block" /> to another browser
          </h1>
          <p className="body-3 max-w-[680px] text-muted">
            Pick a file and share the link. It travels from your device to theirs,
            and nothing is stored on a server.
          </p>
        </div>

        <div className="flex w-full flex-col gap-3">
          <DropZone
            title="Drop a file here to send it"
            hint="Any type of file. You get a link to share on the next screen."
            onFile={startSharing}
          />
          <p className="caption-2 text-muted">No account needed. Encrypted in transit by WebRTC.</p>
        </div>

        {openRoom && (
          <p className="caption-2 text-muted">
            You have a room open.{' '}
            <Link
              href={`/r/${openRoom}`}
              className="caption-1 text-ink underline underline-offset-4 transition-opacity duration-300 ease-soft hover:opacity-70"
            >
              Return to room {openRoom}
            </Link>
          </p>
        )}

        <form onSubmit={join} className="flex w-full flex-col gap-2 text-left" noValidate>
          <label htmlFor="room-code" className="title-4">
            Receiving a file? Enter the code
          </label>
          <div className="flex gap-2">
            <input
              id="room-code"
              className="field tabular-nums"
              value={code}
              onChange={(event) => {
                setCode(event.target.value)
                if (codeError) setCodeError('')
              }}
              placeholder="8 character code or room link"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={Boolean(codeError)}
              aria-describedby={codeError ? 'room-code-error' : undefined}
            />
            <button type="submit" className="btn btn-secondary">
              Join
              <ArrowRight size={20} aria-hidden />
            </button>
          </div>
          {codeError && (
            <p id="room-code-error" className="caption-2 text-danger" role="alert">
              {codeError}
            </p>
          )}
        </form>
      </section>

      <Reveal>
        <section className="mx-auto flex w-full max-w-4xl flex-col gap-8" aria-labelledby="how">
          <h2 id="how" className="heading-5 text-center">
            How it works
          </h2>
          <ol className="grid gap-4 sm:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="card flex flex-col gap-2">
                <span className="caption-3 text-muted tabular-nums">Step {index + 1}</span>
                <h3 className="title-3">{step.title}</h3>
                <p className="body-6 text-muted">{step.text}</p>
              </li>
            ))}
          </ol>
        </section>
      </Reveal>

      <section aria-label="Why Hikari Beam" className="py-16">
        <TaglineReveal
          lines={['No upload. No waiting room.', 'Your file goes from your device', 'to theirs while you watch.']}
        />
      </section>
    </div>
  )
}
