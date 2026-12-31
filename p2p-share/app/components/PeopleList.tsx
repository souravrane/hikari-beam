import { CheckCircle, WarningCircle } from '@phosphor-icons/react'
import { peerLabel } from '@/format'
import { describeReceiver } from '@/people'
import type { ReceiverView } from '@/room-client'
import ProgressBar from './ProgressBar'

interface PeopleListProps {
  people: ReceiverView[]
  hasFile: boolean
  hasTurn: boolean
  onRetry: (peerId: string) => void
}

export default function PeopleList({ people, hasFile, hasTurn, onRetry }: PeopleListProps) {
  return (
    <section className="card flex flex-col gap-4" aria-label="People">
      <div className="flex items-center justify-between gap-2">
        <h2 className="title-3">People in this room</h2>
        <span className="caption-1 text-muted tabular-nums">{people.length}</span>
      </div>

      {people.length === 0 ? (
        <p className="body-6 text-muted">
          Nobody has joined yet. Send them the link and keep this tab open.
        </p>
      ) : (
        <ul className="flex flex-col gap-4">
          {people.map((person) => {
            const { link, transfer, route } = person
            const showBar = transfer.status !== 'idle'
            const failed = link === 'failed' && transfer.status !== 'complete'
            const fraction =
              transfer.status === 'complete'
                ? 1
                : transfer.total > 0
                ? transfer.bytes / transfer.total
                : 0
            return (
              <li key={person.peerId} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <span className="title-4 flex-1 truncate">{peerLabel(person.peerId)}</span>
                  {link === 'connected' && route && (
                    <span
                      className="caption-4 rounded-full bg-raised px-2 py-1 text-muted"
                      title={
                        route === 'direct'
                          ? 'Data flows straight between the two devices'
                          : 'Data flows through a relay because the networks block a direct path'
                      }
                    >
                      {route === 'direct' ? 'Direct' : 'Relayed'}
                    </span>
                  )}
                  {transfer.status === 'complete' && (
                    <CheckCircle size={20} weight="fill" className="text-success" aria-hidden />
                  )}
                  {failed && (
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => onRetry(person.peerId)}
                    >
                      Try again
                    </button>
                  )}
                </div>
                {showBar && (
                  <ProgressBar
                    value={fraction}
                    tone={
                      transfer.status === 'complete'
                        ? 'success'
                        : link === 'connected' && transfer.status === 'active'
                        ? 'accent'
                        : 'muted'
                    }
                    label={`Transfer to ${peerLabel(person.peerId)}`}
                  />
                )}
                <p
                  className={`caption-2 flex items-start gap-1 tabular-nums ${
                    failed ? 'text-danger' : 'text-muted'
                  }`}
                >
                  {failed && <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden />}
                  <span>
                    {describeReceiver(person, hasFile)}
                    {failed && !hasTurn &&
                      '. No relay is set up, so some networks cannot reach each other.'}
                  </span>
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
