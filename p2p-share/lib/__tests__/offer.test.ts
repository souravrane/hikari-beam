import test from 'node:test'
import assert from 'node:assert/strict'
import { decideOffer } from '../offer.ts'
import type { FileMeta } from '../protocol.ts'

const video: FileMeta = {
  id: 'f-video', name: 'video.mp4', size: 300_000, mime: 'video/mp4', chunkSize: 65536, totalChunks: 5,
}
const photo: FileMeta = { ...video, id: 'f-photo', name: 'photo.jpg' }

test('a first offer is shown and waits for the person to press Download', () => {
  assert.equal(decideOffer({ current: null, offered: video, status: 'idle' }), 'show')
})

test('the same file offered again while idle is just shown', () => {
  assert.equal(decideOffer({ current: video, offered: video, status: 'idle' }), 'show')
})

test('the same file offered again during a download resumes it', () => {
  assert.equal(decideOffer({ current: video, offered: video, status: 'paused' }), 'resume')
  assert.equal(decideOffer({ current: video, offered: video, status: 'active' }), 'resume')
})

test('the same file offered again after it was saved confirms delivery', () => {
  assert.equal(decideOffer({ current: video, offered: video, status: 'complete' }), 'confirm')
})

test('a different file replaces whatever was there', () => {
  for (const status of ['idle', 'active', 'paused', 'complete'] as const) {
    assert.equal(decideOffer({ current: video, offered: photo, status }), 'replace')
  }
})

test('a file with the same id but another size is treated as a different file', () => {
  const resized = { ...video, size: 400_000, totalChunks: 7 }
  assert.equal(decideOffer({ current: video, offered: resized, status: 'paused' }), 'replace')
})

test('a sender with no file yet does not discard a download in progress', () => {
  // The sender reloaded their page and has not picked the file again yet.
  assert.equal(decideOffer({ current: video, offered: null, status: 'active' }), 'hold')
  assert.equal(decideOffer({ current: video, offered: null, status: 'paused' }), 'hold')
})

test('a sender with no file yet does not take away a finished download', () => {
  assert.equal(decideOffer({ current: video, offered: null, status: 'complete' }), 'hold')
})

test('a sender with no file clears an offer nobody accepted', () => {
  assert.equal(decideOffer({ current: video, offered: null, status: 'idle' }), 'clear')
  assert.equal(decideOffer({ current: null, offered: null, status: 'idle' }), 'clear')
})
