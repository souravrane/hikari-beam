'use client'

import { useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { UploadSimple } from '@phosphor-icons/react'

interface DropZoneProps {
  title: string
  hint: string
  buttonLabel?: string
  onFile: (file: File) => void
}

export default function DropZone({ title, hint, buttonLabel = 'Choose a file', onFile }: DropZoneProps) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files?.[0]
    if (file) onFile(file)
  }

  return (
    <div
      onDrop={onDrop}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      className={`flex flex-col items-center gap-4 rounded-3xl border-2 border-dashed p-8 text-center transition-[background-color,border-color] duration-300 ease-soft ${
        dragging ? 'border-accent bg-raised' : 'border-line bg-surface'
      }`}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-raised text-ink">
        <UploadSimple size={24} aria-hidden />
      </div>
      <div className="flex flex-col gap-1">
        <p className="title-1">{title}</p>
        <p className="body-6 text-muted">{hint}</p>
      </div>
      <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>
        {buttonLabel}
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
          if (file) onFile(file)
        }}
      />
    </div>
  )
}
