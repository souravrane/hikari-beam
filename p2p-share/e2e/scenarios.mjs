// Two browser transfer scenarios. See TESTING.md.
//   node e2e/scenarios.mjs [scenario ...]
// Expects the web app on http://localhost:3000 and port 3001 free: this
// script starts, kills and restarts its own signaling server.
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { launch, profileDir, pickFile, captureSave, clickButton, savedHash, hydrated } from './cdp.mjs'

const BASE = process.env.APP_URL || 'http://localhost:3000'
const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const which = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- signaling server owned by this script ----
let signaling = null
async function startSignaling() {
  signaling = spawn(process.execPath, ['server.js'], { cwd: `${ROOT}/signaling-server`, env: { ...process.env, PORT: '3001' }, stdio: 'ignore' })
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch('http://localhost:3001/health')).ok) return } catch {}
    await sleep(100)
  }
  throw new Error('signaling server did not start')
}
async function stopSignaling() {
  if (!signaling) return
  const proc = signaling; signaling = null
  await new Promise((resolve) => { proc.once('exit', resolve); proc.kill('SIGKILL') })
}

// ---- page helpers ----
const seededFile = (mb, name = 'holiday-video.mp4') => `
  const size = Math.floor(${mb} * 1024 * 1024) + (${mb} > 0 ? 12345 : 0);
  const words = new Uint32Array(Math.ceil(size / 4));
  let x = 0x9e3779b9;
  for (let i = 0; i < words.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; words[i] = x; }
  const bytes = new Uint8Array(words.buffer, 0, size);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  window.__file = new File([bytes], '${name}', { type: 'video/mp4', lastModified: 1700000000000 });
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')`
const countSends = `
  if (!window.__sendPatched) {
    window.__sendPatched = true; window.__binarySent = 0;
    const orig = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (d) { if (typeof d !== 'string') window.__binarySent += d.byteLength; return orig.call(this, d) }
  }
  return true`
const receivedMB = `
  const line = document.querySelector('main').innerText.split('\\n').find(l => / of /.test(l));
  if (!line) return -1;
  const m = line.match(/^([\\d.]+) (KB|MB|GB)/); if (!m) return -1;
  return +m[1] * ({ KB: 1 / 1024, MB: 1, GB: 1024 })[m[2]]`
const mainText = async (page) => (await page.text()).split('\n').filter(Boolean)
const has = (text) => `document.querySelector('main').innerText.includes(${JSON.stringify(text)})`
const downloadReady = `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Download' && !b.disabled)`

const COUNT_PCS = `
  window.__pcCount = 0;
  const Orig = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...a) { window.__pcCount++; return new Orig(...a) };
  window.RTCPeerConnection.prototype = Orig.prototype;`
async function openRoom(browser, mb, name) {
  const sender = await browser.page(BASE, await browser.context(), COUNT_PCS)
  await sender.waitFor(hydrated, 'home page')
  const hash = await sender.evaluate(seededFile(mb, name))
  await sender.evaluate(pickFile)
  const url = await sender.waitFor(`location.pathname.startsWith('/r/') && location.href`, 'room url')
  await sender.waitFor(has('Share this link'), 'sender view')
  return { sender, url, hash }
}
async function join(browser, url) {
  const receiver = await browser.page(url, await browser.context(), COUNT_PCS)
  await receiver.waitFor(downloadReady, 'Download button')
  await receiver.evaluate(captureSave)
  return receiver
}
async function finish(receiver, hash, label, timeoutMs = 120000) {
  await receiver.waitFor(`!!window.__saved`, `${label}: download to finish`, timeoutMs)
  const saved = await receiver.evaluate(savedHash)
  const ok = saved.hash === hash
  console.log(`  ${label}: ${saved.bytes} bytes, name "${saved.name}", hash ${ok ? 'MATCH' : 'MISMATCH'}`)
  if (!ok) throw new Error(`${label}: hash mismatch`)
  return saved
}
const results = []
async function scenario(name, fn) {
  if (which.length && !which.includes(name)) return
  console.log(`\n=== ${name}`)
  const browser = await launch({ profile: profileDir(name), port: 9340 + results.length })
  try { await fn(browser); results.push([name, 'PASS']) }
  catch (error) { console.log('  FAILED:', error.message.slice(0, 700)); results.push([name, 'FAIL']) }
  finally { await browser.close() }
}

await startSignaling()
try {
  await scenario('sender-reload', async (browser) => {
    const { sender, url, hash } = await openRoom(browser, 300)
    const receiver = await join(browser, url)
    await receiver.evaluate(clickButton('Download'))
    await receiver.waitFor(`(${`(() => { const l = document.querySelector('main').innerText.split('\\n').find(l => / of /.test(l)); const m = l && l.match(/^([\\d.]+) MB/); return m ? +m[1] : 0 })()`}) > 60`, 'first 60 MB')
    const before = await receiver.evaluate(receivedMB)
    await sender.reload()
    await sleep(1500)
    console.log(`  sender reloaded with receiver at ${before.toFixed(1)} MB of 300 MB`)
    console.log('  receiver during outage:', (await mainText(receiver)).slice(4).join(' | ').slice(0, 260))
    await sender.waitFor(hydrated, 'sender room page after reload')
    console.log('  sender after reload:', (await mainText(sender)).slice(0, 9).join(' | ').slice(0, 300))
    await sender.evaluate(countSends)
    const hash2 = await sender.evaluate(seededFile(300))
    if (hash2 !== hash) throw new Error('regenerated file differs')
    let low = Infinity
    const watch = setInterval(async () => { const v = await receiver.evaluate(receivedMB).catch(() => -1); if (v >= 0 && v < low) low = v }, 150)
    try {
      await sender.evaluate(pickFile)
      await finish(receiver, hash, 'after sender reload')
    } finally { clearInterval(watch) }
    const resent = (await sender.evaluate(`return window.__binarySent`)) / 1048576
    console.log(`  lowest progress seen after reload: ${low.toFixed(1)} MB; sender sent ${resent.toFixed(1)} MB after reload (whole file is 300 MB)`)
    if (resent > 300 - before + 8) throw new Error('sender resent more than the missing part')
    await sender.waitFor(has('Delivered'), 'sender shows Delivered')
  })

  await scenario('server-restart', async (browser) => {
    const { sender, url, hash } = await openRoom(browser, 450)
    const receiver = await join(browser, url)
    await receiver.evaluate(clickButton('Download'))
    await receiver.waitFor(has(' of 450 MB'), 'transfer started')
    await sleep(1000)
    const at = await receiver.evaluate(receivedMB)
    await stopSignaling()
    console.log(`  signaling server killed with receiver at ${at.toFixed(1)} MB`)
    await sender.waitFor(has('Server connection lost'), 'sender notices the server is gone')
    await receiver.waitFor(has('Server connection lost'), 'receiver notices the server is gone')
    await sleep(1000)
    const later = await receiver.evaluate(receivedMB)
    console.log(`  while the server is down: ${later.toFixed(1)} MB (was ${at.toFixed(1)} MB)`)
    if (later <= at) throw new Error('transfer stalled while the server was down')
    await startSignaling()
    // Watch both pages until the download ends.
    let backAt = null, bad = new Set()
    while (!(await receiver.evaluate('return !!window.__saved'))) {
      const [s, r] = await Promise.all([sender.text(), receiver.text()])
      if (backAt === null && s.includes('Connected to the server') && r.includes('Connected to the server')) backAt = await receiver.evaluate(receivedMB)
      for (const phrase of ['Paused', 'Reconnecting to the sender', 'Connecting to the sender', 'Waiting for the sender', "Couldn't connect"]) if (r.includes(phrase)) bad.add('receiver: ' + phrase)
      for (const phrase of ['Reconnecting', 'Paused', 'Connecting', "Couldn't connect"]) if (s.split('People in this room')[1]?.includes(phrase)) bad.add('sender: ' + phrase)
      await sleep(100)
    }
    await finish(receiver, hash, 'across server restart')
    const pcs = [await sender.evaluate('return window.__pcCount'), await receiver.evaluate('return window.__pcCount')]
    console.log(`  both back online with receiver at ${backAt === null ? 'NEVER (before the download ended)' : backAt.toFixed(1) + ' MB of 450 MB'}`)
    console.log(`  peer connections created: sender ${pcs[0]}, receiver ${pcs[1]}; interruptions seen after the server came back: ${[...bad].join(', ') || 'none'}`)
    if (backAt === null) throw new Error('the pages did not rejoin before the download ended, so this run proves nothing')
    if (pcs[0] !== 1 || pcs[1] !== 1) throw new Error('the connection was rebuilt across the restart')
    if (bad.size) throw new Error('the transfer was interrupted when the server came back')
    await sender.waitFor(has('Delivered'), 'sender shows Delivered')
    // the room must still work after the restart: a second download from scratch
    await receiver.reload()
    await receiver.waitFor(downloadReady, 'Download button after the restart and a reload', 40000)
    await receiver.evaluate(captureSave)
    await receiver.evaluate(clickButton('Download'))
    await finish(receiver, hash, 'fresh download after restart')
  })

  await scenario('receiver-reload', async (browser) => {
    const { sender, url, hash } = await openRoom(browser, 300)
    const receiver = await join(browser, url)
    await receiver.evaluate(clickButton('Download'))
    await receiver.waitFor(has(' of 300 MB'), 'transfer started')
    await sleep(2000)
    await receiver.reload()
    const seen = new Set()
    const t0 = Date.now()
    while (Date.now() - t0 < 20000) {
      const lines = await mainText(sender)
      seen.add(lines[lines.length - 1])
      if (lines[lines.length - 1].startsWith('Connected. Waiting')) break
      await sleep(100)
    }
    console.log('  sender showed, in order:', [...seen].join('  ->  '))
    if (![...seen].some((s) => s.startsWith('Connected. Waiting'))) throw new Error('sender never returned to ready')
    console.log('  people listed on sender:', (await sender.evaluate(`return document.querySelector('main').innerText.split('People in this room')[1].trim().split('\\n')[0]`)))
    await receiver.waitFor(downloadReady, 'Download button after reload')
    await receiver.evaluate(captureSave)
    await receiver.evaluate(clickButton('Download'))
    await finish(receiver, hash, 'after receiver reload')
  })

  await scenario('background-sender', async (browser) => {
    const { sender, url, hash } = await openRoom(browser, 150)
    // What a hidden tab gets from the browser: timers no faster than once a second, no animation frames.
    await sender.evaluate(`
      const st = window.setTimeout.bind(window), si = window.setInterval.bind(window);
      window.setTimeout = (fn, ms, ...a) => st(fn, Math.max(1000, ms || 0), ...a);
      window.setInterval = (fn, ms, ...a) => si(fn, Math.max(1000, ms || 0), ...a);
      window.requestAnimationFrame = () => 0;
      return true`)
    const receiver = await join(browser, url)
    const t0 = Date.now()
    await receiver.evaluate(clickButton('Download'))
    const saved = await finish(receiver, hash, 'sender with background timer limits')
    const seconds = (Date.now() - t0) / 1000
    console.log(`  ${seconds.toFixed(1)} s, ${(saved.bytes / 1048576 / seconds).toFixed(1)} MB/s`)
    if (seconds > 20) throw new Error('transfer slowed down under background timer limits')
  })

  await scenario('two-receivers', async (browser) => {
    const { sender, url, hash } = await openRoom(browser, 100)
    const a = await join(browser, url)
    const b = await join(browser, url)
    await a.evaluate(clickButton('Download'))
    await b.evaluate(clickButton('Download'))
    await Promise.all([finish(a, hash, 'receiver A'), finish(b, hash, 'receiver B')])
    await sender.waitFor(`document.querySelector('main').innerText.split('Delivered').length === 3`, 'both Delivered')
    // a late joiner after the others are done
    const c = await join(browser, url)
    await c.evaluate(clickButton('Download'))
    await finish(c, hash, 'late joiner C')
  })

  await scenario('delivered-then-leave', async (browser) => {
    const { sender, url, hash } = await openRoom(browser, 20)
    const receiver = await join(browser, url)
    await receiver.evaluate(clickButton('Download'))
    await finish(receiver, hash, 'small file')
    await sender.waitFor(has('Delivered'), 'sender shows Delivered')
    await receiver.close() // what people do once the file is saved
    const seen = new Set()
    const t0 = Date.now()
    // 60 s is how long the server remembers someone who disconnected.
    while (Date.now() - t0 < 75000) {
      const lines = await mainText(sender)
      seen.add(lines[lines.length - 1])
      if (lines[lines.length - 1].includes('left the room')) break
      await sleep(500)
    }
    console.log('  sender showed, in order:', [...seen].join('  ->  '))
    if ([...seen].some((line) => !line.startsWith('Delivered'))) throw new Error('Delivered was replaced by another status')
    if (![...seen].some((line) => line.includes('left the room'))) throw new Error('the person vanished or never showed as left')
  })

  // The receiver's whole browser is frozen, like a laptop with its lid closed,
  // then woken. Nobody presses "Try again": the transfer has to come back by itself.
  for (const seconds of [35, 55]) {
    await scenario(`receiver-suspended-${seconds}`, async (browser) => {
      const { sender, url, hash } = await openRoom(browser, 450)
      const profile = profileDir(`suspended-${seconds}`)
      const other = await launch({ profile, port: 9330 + seconds })
      const signal = (name) => spawnSync('pkill', [`-${name}`, '-f', `user-data-dir=${profile}`])
      try {
        const receiver = await other.page(url, await other.context(), COUNT_PCS)
        await receiver.waitFor(downloadReady, 'Download button')
        await receiver.evaluate(captureSave)
        await receiver.evaluate(clickButton('Download'))
        await receiver.waitFor(has(' of 450 MB'), 'transfer started')
        await sleep(2500)
        const before = await receiver.evaluate(receivedMB)
        signal('STOP')
        const seen = []
        const note = async () => {
          const line = (await mainText(sender)).slice(-1)[0].replace(/^[\d.]+ MB of.*/, 'sending')
          if (seen[seen.length - 1] !== line) seen.push(line)
        }
        const t0 = Date.now()
        while (Date.now() - t0 < seconds * 1000) { await note(); await sleep(500) }
        signal('CONT')
        const woke = Date.now()
        let done = false
        while (!done && Date.now() - woke < 120000) {
          await note()
          done = await receiver.evaluate('return !!window.__saved').catch(() => false)
          await sleep(500)
        }
        console.log(`  frozen at ${before.toFixed(1)} MB for ${seconds} s; sender showed: ${seen.join('  ->  ')}`)
        if (!done) {
          console.log('  receiver now:', (await mainText(receiver)).slice(3).join(' | ').slice(0, 300))
          throw new Error('the transfer did not come back by itself within 120 s of waking')
        }
        console.log(`  finished ${((Date.now() - woke) / 1000).toFixed(0)} s after waking; peer connections created: sender ${await sender.evaluate('return window.__pcCount')}, receiver ${await receiver.evaluate('return window.__pcCount')}`)
        await finish(receiver, hash, `after ${seconds} s frozen`)
        await sender.waitFor(has('Delivered'), 'sender shows Delivered')
      } finally {
        signal('CONT')
        await other.close()
      }
    })
  }

  await scenario('empty-file', async (browser) => {
    const { sender, url, hash } = await openRoom(browser, 0, 'empty.txt')
    const receiver = await join(browser, url)
    await receiver.evaluate(clickButton('Download'))
    const saved = await finish(receiver, hash, 'zero byte file', 15000)
    if (saved.bytes !== 0) throw new Error('expected 0 bytes')
    await sender.waitFor(has('Delivered'), 'sender shows Delivered')
  })

  await scenario('cancel-and-redo', async (browser) => {
    const { sender, url, hash } = await openRoom(browser, 300)
    const receiver = await join(browser, url)
    await receiver.evaluate(clickButton('Download'))
    await receiver.waitFor(has(' of 300 MB'), 'transfer started')
    await sleep(1500)
    console.log('  buttons while downloading:', await receiver.evaluate(`return [...document.querySelectorAll('main button')].map(b => b.textContent.trim()).join(', ')`))
    const cancelled = await receiver.evaluate(clickButton('Cancel'))
    if (!cancelled) throw new Error('no Cancel button')
    await receiver.waitFor(downloadReady, 'Download button after cancel')
    await sleep(500)
    console.log('  sender after cancel:', (await mainText(sender)).slice(-1)[0])
    await receiver.evaluate(clickButton('Download'))
    await finish(receiver, hash, 'download after cancel')
  })
} finally {
  await stopSignaling()
}
console.log('\n' + results.map(([n, r]) => `${r}  ${n}`).join('\n'))
if (results.some(([, r]) => r !== 'PASS')) process.exitCode = 1
