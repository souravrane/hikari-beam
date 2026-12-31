'use client'

import { useEffect, useState } from 'react'
import { Check, Copy } from '@phosphor-icons/react'

export default function ShareLink({ roomId }: { roomId: string }) {
  const [url, setUrl] = useState('')
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setUrl(`${window.location.origin}/r/${roomId}`)
  }, [roomId])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setFailed(false)
      setCopied(true)
    } catch {
      setFailed(true)
    }
  }

  return (
    <section className="card flex flex-col gap-3" aria-label="Share">
      <div className="flex flex-col gap-1">
        <h2 className="title-3">Share this link</h2>
        <p className="caption-2 text-muted">
          Anyone who opens it can download the file while this tab stays open.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          className="field tabular-nums"
          readOnly
          value={url}
          aria-label="Room link"
          onFocus={(event) => event.target.select()}
        />
        <button type="button" className="btn btn-primary" onClick={copy} disabled={!url}>
          {copied ? <Check size={20} aria-hidden /> : <Copy size={20} aria-hidden />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
      <p className="caption-2 text-muted">
        Or give them the code <span className="caption-1 text-ink tabular-nums">{roomId}</span>
      </p>
      {failed && (
        <p className="caption-2 text-danger" role="alert">
          Copy failed. Select the link and copy it by hand.
        </p>
      )}
    </section>
  )
}
