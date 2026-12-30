// Minimal Chrome DevTools Protocol driver for the transfer scenarios.
// No dependencies; needs Node 22 or newer (built in WebSocket) and Chrome.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CHROME =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

/** A throwaway Chrome profile directory for one run. */
export const profileDir = (name) => join(tmpdir(), `hikari-e2e-${process.pid}-${name}`)

export async function launch({ port = 9333, profile, headless = true }) {
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  const args = [
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', 'about:blank',
  ]
  if (headless) args.unshift('--headless=new')
  const proc = spawn(CHROME, args, { stdio: 'ignore' })
  let version
  for (let i = 0; i < 50; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break }
    catch { await new Promise((r) => setTimeout(r, 200)) }
  }
  if (!version) { proc.kill(); throw new Error('Chrome did not start') }
  const ws = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let seq = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    const waiter = pending.get(message.id)
    if (!waiter) return
    pending.delete(message.id)
    message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result)
  }
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params, sessionId }))
    })

  async function page(url, browserContextId, init) {
    const { targetId } = await send('Target.createTarget', { url: init ? 'about:blank' : url, browserContextId })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Runtime.enable', {}, sessionId)
    if (init) {
      await send('Page.enable', {}, sessionId)
      await send('Page.addScriptToEvaluateOnNewDocument', { source: init }, sessionId)
      await send('Page.navigate', { url }, sessionId)
    }
    const evaluate = async (expression) => {
      const result = await Promise.race([
        send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true }, sessionId),
        new Promise((_, reject) => setTimeout(() => reject(new Error('page did not answer in 60 s: ' + expression.trim().slice(0, 80))), 60000)),
      ])
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
      return result.result.value
    }
    const waitFor = async (expression, label, timeoutMs = 30000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const value = await evaluate(`return (${expression})`).catch(() => null)
        if (value) return value
        await new Promise((r) => setTimeout(r, 200))
      }
      throw new Error(`timed out waiting for ${label}: ` + await evaluate(`return document.body.innerText.slice(0, 400)`).catch(() => '?'))
    }
    const text = () => evaluate(`return document.querySelector('main')?.innerText ?? document.body.innerText`)
    const reload = () => send('Page.reload', {}, sessionId)
    const close = () => send('Target.closeTarget', { targetId })
    const bringToFront = () => send('Page.bringToFront', {}, sessionId)
    return { evaluate, waitFor, text, reload, close, bringToFront, sessionId, targetId }
  }
  const context = async () => (await send('Target.createBrowserContext')).browserContextId
  const close = async () => {
    try { await send('Browser.close') } catch {}
    proc.kill()
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {}
  }
  return { page, context, close, send }
}

// Page-side helpers, as source strings.
export const makeFile = (mb, name = 'sample.bin') => `
  const size = ${mb} * 1024 * 1024 + 12345;
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 65536) crypto.getRandomValues(bytes.subarray(i, Math.min(size, i + 65536)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  window.__srcHash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  window.__file = new File([bytes], '${name}', { type: 'application/octet-stream', lastModified: 1700000000000 });
  return window.__srcHash`
export const pickFile = `
  const input = document.querySelector('input[type=file]');
  const dt = new DataTransfer(); dt.items.add(window.__file); input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true`
export const captureSave = `
  if (!window.__captureInstalled) {
    window.__captureInstalled = true;
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.hasAttribute('download')) { window.__saved = { href: this.href, name: this.download, at: performance.now() }; return }
      return orig.call(this)
    }
  }
  return true`
export const clickButton = (label) => `
  const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)});
  if (!b) return false; b.click(); return true`
export const savedHash = `
  const buf = await (await fetch(window.__saved.href)).arrayBuffer();
  const d = await crypto.subtle.digest('SHA-256', buf);
  return { bytes: buf.byteLength, name: window.__saved.name, hash: [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('') }`
export const progressLine = `
  return (document.querySelector('main').innerText.split('\\n').find(l => / of /.test(l)) || '').split(' · ')[0]`
/** True once React has attached handlers to the file input (the page is interactive). */
export const hydrated = `(() => { const i = document.querySelector('input[type=file]'); return !!i && Object.keys(i).some(k => k.startsWith('__reactProps')) })()`
