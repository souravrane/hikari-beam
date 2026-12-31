import test from 'node:test'
import assert from 'node:assert/strict'
import { formatBytes, formatSpeed, formatTimeLeft, peerLabel } from '../format.ts'

test('formatBytes picks a readable unit', () => {
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(999), '999 B')
  assert.equal(formatBytes(1024), '1 KB')
  assert.equal(formatBytes(1536), '1.5 KB')
  assert.equal(formatBytes(150 * 1024 * 1024), '150 MB')
  assert.equal(formatBytes(2.25 * 1024 ** 3), '2.25 GB')
})

test('formatSpeed appends per second', () => {
  assert.equal(formatSpeed(2 * 1024 * 1024), '2 MB/s')
})

test('formatTimeLeft is coarse and human', () => {
  assert.equal(formatTimeLeft(null), '')
  assert.equal(formatTimeLeft(0.4), 'a few seconds left')
  assert.equal(formatTimeLeft(42), '42 s left')
  assert.equal(formatTimeLeft(125), '2 min left')
  assert.equal(formatTimeLeft(3600 * 2 + 60 * 5), '2 h 5 min left')
  assert.equal(formatTimeLeft(Infinity), '')
})

test('peerLabel is short, stable and distinct per id', () => {
  assert.equal(peerLabel('abcdefgh-1234'), peerLabel('abcdefgh-1234'))
  assert.notEqual(peerLabel('abcdefgh-1234'), peerLabel('zzzzzzzz-9999'))
  assert.match(peerLabel('abcdefgh-1234'), /^Guest [A-Z0-9]{4}$/)
})
