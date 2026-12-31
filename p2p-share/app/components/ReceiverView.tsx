'use client'

import { CheckCircle, DownloadSimple, WarningCircle } from '@phosphor-icons/react'
import { formatBytes, formatSpeed, formatTimeLeft } from '@/format'
import type { RoomClient, RoomSnapshot } from '@/room-client'
import FileCard from './FileCard'
import ProgressBar from './ProgressBar'

interface ReceiverViewProps {
  state: RoomSnapshot
  client: RoomClient
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card flex flex-col gap-1">
      <h2 className="title-3">{title}</h2>
      <p className="body-6 text-muted">{children}</p>
    </section>
  )
}

export default function ReceiverView({ state, client }: ReceiverViewProps) {
  const { download, file, link, route } = state
  const inProgress = download.status === 'active' || download.status === 'paused'
  const kept = inProgress ? ' Your download is kept and carries on when they are back.' : ''

  let connection: React.ReactNode = null
  if (!state.hostPresent) {
    connection = (
      <Notice title="Waiting for the sender">
        The sender is not in this room right now. This page connects by itself as soon as
        they open it.{kept}
      </Notice>
    )
  } else if (link === 'failed') {
    connection = (
      <section className="card flex flex-col gap-3" role="alert">
        <div className="flex items-start gap-2">
          <WarningCircle size={20} className="mt-0.5 shrink-0 text-danger" aria-hidden />
          <div className="flex flex-col gap-1">
            <h2 className="title-3">Couldn&apos;t connect to the sender</h2>
            <p className="body-6 text-muted">
              Your network and theirs could not find a path to each other.
              {state.hasTurn
                ? ' Check that both of you are online and try again.'
                : ' No relay is set up for this app, so some networks cannot connect.'}
            </p>
          </div>
        </div>
        <button type="button" className="btn btn-secondary self-start" onClick={() => client.retry()}>
          Try again
        </button>
      </section>
    )
  } else if (link !== 'connected') {
    connection = (
      <Notice title={link === 'reconnecting' ? 'Reconnecting to the sender' : 'Connecting to the sender'}>
        {link === 'reconnecting'
          ? `The connection dropped. Trying to restore it.${kept}`
          : 'Setting up a direct connection between your browsers.'}
      </Notice>
    )
  } else if (!file) {
    connection = (
      <Notice title="Connected">The sender has not chosen a file yet.</Notice>
    )
  } else if (!state.senderHasFile && inProgress) {
    connection = (
      <Notice title="Waiting for the sender to choose the file again">
        They reloaded their page, so their browser needs the file picked once more. Your
        download is kept and carries on as soon as they do.
      </Notice>
    )
  }

  const fraction =
    download.status === 'complete' ? 1 : download.total > 0 ? download.bytes / download.total : 0
  const details = [`${formatBytes(download.bytes)} of ${formatBytes(download.total)}`]
  if (download.speed > 0) details.push(formatSpeed(download.speed))
  const left = formatTimeLeft(download.eta)
  if (left) details.push(left)

  return (
    <div className="flex flex-col gap-4">
      {connection}

      {file && (
        <FileCard
          name={file.name}
          size={file.size}
          action={
            link === 'connected' && route ? (
              <span className="caption-4 rounded-full bg-raised px-2 py-1 text-muted">
                {route === 'direct' ? 'Direct' : 'Relayed'}
              </span>
            ) : null
          }
        >
          {download.status === 'idle' && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={link !== 'connected'}
              onClick={() => client.acceptFile()}
            >
              <DownloadSimple size={20} aria-hidden />
              Download
            </button>
          )}

          {inProgress && (
            <div className="flex flex-col gap-2">
              <ProgressBar
                value={fraction}
                tone={download.status === 'active' && link === 'connected' ? 'accent' : 'muted'}
                label="Download progress"
              />
              <div className="flex items-center justify-between gap-2">
                <p className="caption-2 text-muted tabular-nums">
                  {download.status === 'paused' || link !== 'connected'
                    ? `Paused at ${formatBytes(download.bytes)} of ${formatBytes(download.total)}`
                    : details.map((detail, i) => (
                        <span key={i} className="whitespace-nowrap">
                          {i > 0 ? ' · ' : ''}
                          {detail}
                        </span>
                      ))}
                </p>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={() => client.cancelDownload()}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {download.status === 'complete' && (
            <div className="flex flex-col gap-3">
              <ProgressBar value={1} tone="success" label="Download progress" />
              <div className="flex items-center justify-between gap-2">
                <p className="caption-1 flex items-center gap-1 text-success">
                  <CheckCircle size={20} weight="fill" aria-hidden />
                  Download complete. Check your downloads folder.
                </p>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => client.saveFile()}
                >
                  Save again
                </button>
              </div>
            </div>
          )}
        </FileCard>
      )}
    </div>
  )
}
