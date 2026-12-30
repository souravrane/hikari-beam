import test from 'node:test'
import assert from 'node:assert/strict'
import { FlowWindow } from '../flow.ts'

const options = { initial: 1000, step: 100, max: 1500 }

test('allows the initial window beyond the starting offset', () => {
  const flow = new FlowWindow(5000, options)
  assert.equal(flow.room(5000), 1000)
  assert.equal(flow.room(5600), 400)
  assert.equal(flow.room(6000), 0)
  assert.equal(flow.room(7000), 0)
})

test('an ack slides the window forward and widens it by one step', () => {
  const flow = new FlowWindow(0, options)
  flow.ack(600)
  assert.equal(flow.room(600), 1100)
  assert.equal(flow.room(1700), 0)
})

test('the window stops growing at its maximum', () => {
  const flow = new FlowWindow(0, options)
  for (let acked = 100; acked <= 2000; acked += 100) flow.ack(acked)
  assert.equal(flow.room(2000), 1500)
})

test('stale or repeated acks change nothing', () => {
  const flow = new FlowWindow(0, options)
  flow.ack(600)
  flow.ack(600)
  flow.ack(200)
  assert.equal(flow.room(600), 1100)
})

test('wait resolves on the next ack', async () => {
  const flow = new FlowWindow(0, options)
  let woke = false
  const waiting = flow.wait().then(() => (woke = true))
  await Promise.resolve()
  assert.equal(woke, false)
  flow.ack(100)
  await waiting
  assert.equal(woke, true)
})

test('wait resolves when the window is closed, and at once afterwards', async () => {
  const flow = new FlowWindow(0, options)
  const waiting = flow.wait()
  flow.close()
  await waiting
  await flow.wait()
  assert.equal(flow.closed, true)
})
