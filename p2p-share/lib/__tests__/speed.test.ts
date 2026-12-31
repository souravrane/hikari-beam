import test from 'node:test'
import assert from 'node:assert/strict'
import { SpeedMeter } from '../speed.ts'

test('eta is null before two samples', () => {
  const meter = new SpeedMeter()
  assert.equal(meter.bytesPerSecond, 0)
  assert.equal(meter.eta(1000), null)
  meter.add(0, 0)
  assert.equal(meter.eta(1000), null)
})

test('steady rate converges', () => {
  const meter = new SpeedMeter()
  for (let second = 0; second <= 10; second++) {
    meter.add(second * 1_000_000, second * 1000)
  }
  assert.ok(Math.abs(meter.bytesPerSecond - 1_000_000) < 10_000)
  const eta = meter.eta(5_000_000)
  assert.ok(eta !== null && Math.abs(eta - 5) < 0.1)
})

test('samples closer than the window are merged', () => {
  const meter = new SpeedMeter()
  meter.add(0, 0)
  meter.add(100, 10)
  assert.equal(meter.bytesPerSecond, 0)
  meter.add(1_000_000, 1000)
  assert.ok(Math.abs(meter.bytesPerSecond - 1_000_000) < 10_000)
})

test('a stalled transfer has no eta', () => {
  const meter = new SpeedMeter()
  for (let second = 0; second <= 10; second++) meter.add(500, second * 1000)
  assert.equal(meter.bytesPerSecond, 0)
  assert.equal(meter.eta(1000), null)
})

test('reset forgets history', () => {
  const meter = new SpeedMeter()
  meter.add(0, 0)
  meter.add(1_000_000, 1000)
  meter.reset()
  assert.equal(meter.bytesPerSecond, 0)
})
