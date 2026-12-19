/**
 * Security regression tests for the contact endpoint — the site's only
 * server-side code. Run with `npm test` (Node's built-in runner; no network:
 * Turnstile and Resend are replaced with a stub `fetch`).
 */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import handler from '../api/contact.ts'

type Sent = { url: string; init: RequestInit }
let sent: Sent[] = []
let turnstileOk = true

const realFetch = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = String(input)
  sent.push({ url, init })
  if (url.includes('turnstile')) return Response.json({ success: turnstileOk })
  if (url.includes('api.resend.com')) return Response.json({ id: 'test' })
  return realFetch(input, init)
}) as typeof fetch

let ipCounter = 0
const freshIp = () => `203.0.113.${++ipCounter}`

beforeEach(() => {
  sent = []
  turnstileOk = true
  process.env.RESEND_API_KEY = 're_test'
  process.env.CONTACT_TO_EMAIL = 'owner@example.com'
  process.env.TURNSTILE_SECRET_KEY = 'real-secret'
  delete process.env.VERCEL_ENV
})

const validBody = () => ({
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  message: 'Hello there.',
  company: '',
  elapsedMs: 10_000,
  turnstileToken: 'tok',
})

type CallOpts = { method?: string; headers?: Record<string, string>; body?: unknown; ip?: string }

async function call({ method = 'POST', headers = {}, body = validBody(), ip = freshIp() }: CallOpts = {}) {
  const out = { status: 0, json: undefined as unknown as { ok: boolean; error?: string }, headers: {} as Record<string, string> }
  const req = {
    method,
    headers: {
      host: 'ameliasflight.com',
      origin: 'https://ameliasflight.com',
      'content-type': 'application/json',
      'x-real-ip': ip,
      ...headers,
    },
    body,
  }
  const res = {
    setHeader(k: string, v: string) {
      out.headers[k.toLowerCase()] = v
    },
    status(code: number) {
      out.status = code
      return res
    },
    json(payload: { ok: boolean; error?: string }) {
      out.json = payload
      return res
    },
  }
  await handler(req as never, res as never)
  return out
}

const emails = () => sent.filter((s) => s.url.includes('api.resend.com'))
const emailPayload = () => JSON.parse(String(emails()[0]!.init.body)) as Record<string, string>

test('a valid submission is verified, then emailed once', async () => {
  const r = await call()
  assert.equal(r.status, 200)
  assert.deepEqual(r.json, { ok: true })
  assert.equal(emails().length, 1)
  assert.equal(emailPayload().reply_to, 'ada@example.com')
  assert.equal(r.headers['cache-control'], 'no-store')
})

test('non-POST methods are rejected', async () => {
  const r = await call({ method: 'GET' })
  assert.equal(r.status, 405)
  assert.equal(sent.length, 0)
})

test('cross-origin requests are rejected', async () => {
  const foreign: Record<string, string>[] = [
    { origin: 'https://evil.example' },
    { origin: 'null' },
    { origin: 'https://ameliasflight.com.evil.example' },
    { 'sec-fetch-site': 'cross-site' },
  ]
  for (const headers of foreign) {
    const r = await call({ headers })
    assert.equal(r.status, 403, JSON.stringify(headers))
  }
  assert.equal(sent.length, 0)
})

test('requests without an Origin header (non-browser clients) still pass the origin check', async () => {
  const r = await call({ headers: { origin: '' } })
  assert.equal(r.status, 200)
})

test('only application/json bodies are accepted', async () => {
  for (const ct of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', '']) {
    const r = await call({ headers: { 'content-type': ct }, body: JSON.stringify(validBody()) })
    assert.equal(r.status, 415, ct)
  }
  assert.equal(sent.length, 0)
})

test('oversized and malformed bodies are rejected before any work', async () => {
  assert.equal((await call({ headers: { 'content-length': String(1024 * 1024) } })).status, 413)
  for (const body of [null, 'a string', 42, [validBody()]]) {
    assert.equal((await call({ body })).status, 400)
  }
  assert.equal(sent.length, 0)
})

test('a body getter that throws (invalid JSON) becomes a 400, not a crash', async () => {
  const out = { status: 0 }
  const req = {
    method: 'POST',
    headers: { host: 'ameliasflight.com', 'content-type': 'application/json', 'x-real-ip': freshIp() },
    get body() {
      throw new Error('Invalid JSON')
    },
  }
  const res = { setHeader() {}, status: (c: number) => ((out.status = c), res), json: () => res }
  await handler(req as never, res as never)
  assert.equal(out.status, 400)
})

test('honeypot and timing trap report success but send nothing', async () => {
  const a = await call({ body: { ...validBody(), company: 'Acme' } })
  const dropped = [a]
  // Too fast, just under the threshold, negative, not a number, or absent.
  for (const elapsedMs of [0, 2999, -60_000, 'soon', '10000', null, undefined]) {
    dropped.push(await call({ body: { ...validBody(), elapsedMs } }))
  }
  for (const r of dropped) assert.deepEqual([r.status, r.json], [200, { ok: true }])
  assert.equal(sent.length, 0)
})

test('a visitor whose clock disagrees with the server by minutes is still delivered', async () => {
  for (const skewMs of [7 * 60_000, -7 * 60_000]) {
    sent = []
    // What the browser does: two readings of its own (wrong) clock, ten
    // seconds apart. Only the difference is posted, so the skew cancels.
    const openedAt = Date.now() + skewMs
    const submittedAt = openedAt + 10_000
    // `startedAt` is the absolute timestamp older clients posted; the server
    // compared it with its own clock and silently dropped fast-clock visitors.
    const body = { ...validBody(), elapsedMs: submittedAt - openedAt, startedAt: openedAt }
    const r = await call({ body })
    assert.deepEqual([r.status, r.json], [200, { ok: true }], `skew ${skewMs}`)
    assert.equal(emails().length, 1, `skew ${skewMs}`)
  }
})

test('the timing trap passes at exactly its threshold', async () => {
  assert.equal((await call({ body: { ...validBody(), elapsedMs: 3000 } })).status, 200)
  assert.equal(emails().length, 1)
})

test('non-string fields are not coerced', async () => {
  const r = await call({ body: { ...validBody(), name: { toString: 'x' }, message: ['hi there'] } })
  assert.equal(r.status, 400)
  assert.equal(sent.length, 0)
})

test('line breaks and control characters cannot reach the subject line', async () => {
  const name = 'Eve\r\nBcc: victim@example.com\u2028X-Injected: 1\u0000\u202e'
  const r = await call({ body: { ...validBody(), name } })
  assert.equal(r.status, 200)
  const { subject, text } = emailPayload()
  assert.doesNotMatch(subject!, /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e]/)
  assert.match(subject!, /^New message from Eve Bcc: victim@example\.com X-Injected: 1 — /)
  // The name stays on the first line of the body too — it can't forge an "IP:" line.
  assert.match(text!.split('\n')[0]!, /^From: Eve Bcc: .* <ada@example\.com>$/)
})

test('message keeps its newlines but loses other control characters', async () => {
  const r = await call({ body: { ...validBody(), message: 'line one\r\nline two\u0000\u0007\tend' } })
  assert.equal(r.status, 200)
  assert.ok(emailPayload().text!.endsWith('\n\nline one\nline two\tend'))
})

test('addresses that could smuggle headers or extra recipients are rejected', async () => {
  const bad = [
    'a@b.co\r\nBcc: x@y.z',
    'a@b.co, c@d.co',
    'a@b.co;c@d.co',
    'Name <a@b.co>',
    '"a b"@c.co',
    'a@b',
    'a b@c.co',
    'a@b.co>',
    '<script>@b.co',
    'a@-b.co',
    `${'a'.repeat(250)}@b.co`,
  ]
  for (const email of bad) {
    const r = await call({ body: { ...validBody(), email } })
    assert.equal(r.status, 400, email)
  }
  assert.equal(sent.length, 0)
  for (const email of ['first.last+tag@sub.example.co.uk', "o'brien@example.org"]) {
    assert.equal((await call({ body: { ...validBody(), email } })).status, 200, email)
  }
})

test('length limits are enforced', async () => {
  assert.equal((await call({ body: { ...validBody(), name: 'x'.repeat(121) } })).status, 400)
  assert.equal((await call({ body: { ...validBody(), message: 'x'.repeat(5001) } })).status, 400)
  assert.equal((await call({ body: { ...validBody(), turnstileToken: 'x'.repeat(2049) } })).status, 400)
  assert.equal(sent.length, 0)
})

test('a missing or failed CAPTCHA sends nothing', async () => {
  assert.equal((await call({ body: { ...validBody(), turnstileToken: '' } })).status, 400)
  assert.equal(sent.length, 0)
  turnstileOk = false
  assert.equal((await call()).status, 400)
  assert.equal(emails().length, 0)
})

test('a CAPTCHA outage fails closed', async () => {
  const stub = globalThis.fetch
  globalThis.fetch = (async () => {
    throw new Error('network down')
  }) as typeof fetch
  try {
    assert.equal((await call()).status, 400)
  } finally {
    globalThis.fetch = stub
  }
})

test('missing configuration is a 500 and sends nothing', async () => {
  for (const key of ['RESEND_API_KEY', 'CONTACT_TO_EMAIL', 'TURNSTILE_SECRET_KEY']) {
    const saved = process.env[key]
    delete process.env[key]
    assert.equal((await call()).status, 500, key)
    process.env[key] = saved
  }
  assert.equal(sent.length, 0)
})

test("Cloudflare's test secret is refused in production only", async () => {
  process.env.TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA'
  assert.equal((await call()).status, 200) // local / preview
  process.env.VERCEL_ENV = 'production'
  sent = []
  assert.equal((await call()).status, 500)
  assert.equal(sent.length, 0)
})

test('per-IP send limit: the sixth submission in the window is refused', async () => {
  const ip = freshIp()
  for (let i = 0; i < 5; i++) assert.equal((await call({ ip })).status, 200)
  const r = await call({ ip })
  assert.equal(r.status, 429)
  assert.ok(Number(r.headers['retry-after']) > 0)
  assert.equal(emails().length, 5)
  assert.equal((await call()).status, 200) // other visitors are unaffected
})

test('per-IP attempt limit throttles probing with invalid requests', async () => {
  const ip = freshIp()
  for (let i = 0; i < 20; i++) assert.equal((await call({ ip, body: { ...validBody(), name: '' } })).status, 400)
  assert.equal((await call({ ip, body: { ...validBody(), name: '' } })).status, 429)
  assert.equal(sent.length, 0)
})

test('a forged, malformed client address never becomes a key or email content', async () => {
  const r = await call({ headers: { 'x-real-ip': 'evil\r\nheader, <b>' } })
  assert.equal(r.status, 200)
  assert.match(emailPayload().text!, /\nIP: unknown\n/)
})

// Keep last: exhausts the instance-wide ceiling for the rest of the process.
test('global ceiling caps total sends from one instance', async () => {
  let ok = 0
  let limited = 0
  for (let i = 0; i < 40; i++) {
    const r = await call()
    if (r.status === 200) ok++
    else if (r.status === 429) limited++
  }
  assert.ok(limited > 0, 'ceiling was never reached')
  assert.ok(ok < 40)
  assert.equal(emails().length, ok)
})
