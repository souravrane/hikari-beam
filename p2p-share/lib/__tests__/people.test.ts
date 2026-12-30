import test from 'node:test'
import assert from 'node:assert/strict'
import { describeReceiver } from '../people.ts'

const transfer = { status: 'idle' as const, bytes: 0, total: 1000, speed: 0, eta: null }
const person = { link: 'connected' as const, left: false, transfer }

test('a finished transfer says Delivered whatever happened to the connection afterwards', () => {
  // People close the tab as soon as the file is saved.
  const done = { ...transfer, status: 'complete' as const, bytes: 1000 }
  for (const link of ['connected', 'reconnecting', 'connecting', 'failed', 'idle'] as const) {
    assert.equal(describeReceiver({ ...person, link, transfer: done }, true), 'Delivered')
  }
  assert.equal(describeReceiver({ ...person, link: 'idle', left: true, transfer: done }, true), 'Delivered. They have left the room.')
})

test('an unfinished transfer on a dropped connection says it will carry on', () => {
  const active = { ...transfer, status: 'paused' as const, bytes: 400 }
  assert.equal(
    describeReceiver({ ...person, link: 'reconnecting', transfer: active }, true),
    'Reconnecting. The transfer will carry on from where it stopped.'
  )
})

test('a failed connection is reported', () => {
  assert.equal(describeReceiver({ ...person, link: 'failed' }, true), "Couldn't connect")
})

test('a connected person who has not started says what they are waiting for', () => {
  assert.equal(describeReceiver(person, true), 'Connected. Waiting for them to press Download.')
  assert.equal(describeReceiver(person, false), 'Connected')
})

test('a running transfer shows progress', () => {
  const active = { ...transfer, status: 'active' as const, bytes: 500, speed: 0 }
  assert.match(describeReceiver({ ...person, transfer: active }, true), /of/)
})
