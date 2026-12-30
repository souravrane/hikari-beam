import type { ReactNode } from 'react'
import { File as FileIcon } from '@phosphor-icons/react'
import { formatBytes } from '@/format'

interface FileCardProps {
  name: string
  size: number
  /** Buttons shown beside the file name. */
  action?: ReactNode
  /** Progress, status or anything else shown under the file name. */
  children?: ReactNode
}

export default function FileCard({ name, size, action, children }: FileCardProps) {
  return (
    <section className="card flex flex-col gap-4" aria-label="File">
      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-raised text-muted">
          <FileIcon size={24} aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="title-3 truncate" title={name}>
            {name}
          </p>
          <p className="caption-2 text-muted tabular-nums">{formatBytes(size)}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}
