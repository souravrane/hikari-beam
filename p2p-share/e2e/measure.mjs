// Runs N transfers and reports, per run, total seconds and the longest pause in delivery.
//   node e2e/measure.mjs [runs=6] [megabytes=150]
// Expects the web app on http://localhost:3000 and a signaling server on 3001.
import { launch, profileDir, makeFile, pickFile, captureSave, clickButton, hydrated } from './cdp.mjs'
const BASE = process.env.APP_URL || 'http://localhost:3000'
const N = Number(process.argv[2] || 6), MB = Number(process.argv[3] || 150)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const INIT = `
  window.__pcs = [];
  const Orig = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...a) { const pc = new Orig(...a); window.__pcs.push(pc); return pc };
  window.RTCPeerConnection.prototype = Orig.prototype;`
const DELIVERED = `
  const pc = window.__pcs[window.__pcs.length - 1]; if (!pc) return 0; let n = 0;
  (await pc.getStats()).forEach((r) => { if (r.type === 'data-channel') n = r.bytesReceived }); return n`
const rows = []
for (let run = 1; run <= N; run++) {
  const browser = await launch({ profile: profileDir('measure-' + run), port: 9380 + run })
  try {
    const sender = await browser.page(BASE, await browser.context())
    await sender.waitFor(hydrated, 'home')
    await sender.evaluate(makeFile(MB)); await sender.evaluate(pickFile)
    const url = await sender.waitFor(`location.pathname.startsWith('/r/') && location.href`, 'room')
    await sender.waitFor(`document.body.innerText.includes('Share this link')`, 'sender view')
    const receiver = await browser.page(url, await browser.context(), INIT)
    await receiver.waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Download' && !b.disabled)`, 'Download')
    await receiver.evaluate(captureSave)
    const t0 = Date.now()
    await receiver.evaluate(clickButton('Download'))
    let last = 0, lastChange = t0, longest = 0, started = false
    while (!(await receiver.evaluate(`return !!window.__saved`))) {
      if (Date.now() - t0 > 90000) throw new Error('not finished in 90 s')
      const bytes = await receiver.evaluate(DELIVERED)
      const now = Date.now()
      if (bytes > last + 1000) { if (started) longest = Math.max(longest, now - lastChange); started = true; last = bytes; lastChange = now }
      else if (started) longest = Math.max(longest, now - lastChange)
      await sleep(40)
    }
    const seconds = (Date.now() - t0) / 1000
    rows.push({ seconds, longest })
    console.log(`run ${run}: ${seconds.toFixed(1)} s (${(MB / seconds).toFixed(1)} MB/s), longest pause ${longest} ms`)
  } catch (e) { console.log(`run ${run}: ERROR ${e.message.slice(0, 160)}`) }
  finally { await browser.close() }
}
const stalls = rows.filter((r) => r.longest > 400).length
console.log(`SUMMARY: ${rows.length} runs, mean ${(rows.reduce((a, r) => a + r.seconds, 0) / rows.length).toFixed(1)} s, runs with a pause over 0.4 s: ${stalls}, worst pause ${Math.max(...rows.map((r) => r.longest))} ms`)
