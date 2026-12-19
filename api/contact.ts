import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * Contact endpoint for "Send a message".
 *
 * The destination address is never shipped to the browser — it lives only in
 * the CONTACT_TO_EMAIL server env var. This is the site's only server-side
 * code and it is unauthenticated, so every request is treated as hostile:
 *
 *   same-origin check → per-IP attempt limit → honeypot → timing trap →
 *   strict validation + sanitising → per-IP / global send limits →
 *   Turnstile (verified server-side) → Resend
 *
 * Client-side checks are noise filtering only; everything that matters is
 * re-checked here.
 *
 * Required env vars (set in Vercel → Project → Settings → Environment Variables):
 *   RESEND_API_KEY      — Resend API key (https://resend.com, free tier)
 *   CONTACT_TO_EMAIL    — where messages are delivered (e.g. your inbox)
 *   TURNSTILE_SECRET_KEY— Cloudflare Turnstile secret key
 * Optional:
 *   CONTACT_FROM        — verified sender; defaults to Resend's onboarding sender
 */

// The two helpers Vercel's Node runtime adds on top of the plain Node objects.
// Declared locally so the project doesn't need the (large) @vercel/node package
// just for types.
interface Req extends IncomingMessage {
  body?: unknown
}
interface Res extends ServerResponse {
  status(code: number): Res
  json(body: unknown): Res
}

const MIN_FILL_MS = 3000 // humans take longer than this to fill the form
const MAX_NAME = 120
const MAX_EMAIL = 200
const MAX_MESSAGE = 5000
const MAX_TOKEN = 2048 // Turnstile tokens are at most 2048 characters
const MAX_BODY_BYTES = 64 * 1024
const UPSTREAM_TIMEOUT_MS = 8000

const WINDOW_MS = 10 * 60 * 1000
const ATTEMPTS_PER_IP = 20 // any POST, valid or not, per IP per window
const SENDS_PER_IP = 5 // submissions that reach the CAPTCHA, per IP per window
const SENDS_GLOBAL = 30 // emails per hour from one instance, whoever asks
const GLOBAL_WINDOW_MS = 60 * 60 * 1000
const MAX_TRACKED_KEYS = 5000

/**
 * In-memory sliding-window limiter. Serverless instances are ephemeral and not
 * shared, so this is a speed bump rather than a guarantee — Turnstile is the
 * real gate. Memory is bounded: at most `max` timestamps per key, expired keys
 * are swept, and the whole table is dropped if it ever grows past the cap.
 */
function slidingWindow(max: number, windowMs: number) {
  const hits = new Map<string, number[]>()
  let lastSweep = 0

  /** Record one hit for `key`; returns true when the key is over its limit. */
  return (key: string): boolean => {
    const now = Date.now()
    if (now - lastSweep > 60_000) {
      lastSweep = now
      for (const [k, times] of hits) {
        if (now - times[times.length - 1]! >= windowMs) hits.delete(k)
      }
      if (hits.size > MAX_TRACKED_KEYS) hits.clear()
    }
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
    const over = recent.length >= max
    if (!over) recent.push(now)
    hits.set(key, recent)
    return over
  }
}

const tooManyAttempts = slidingWindow(ATTEMPTS_PER_IP, WINDOW_MS)
const tooManySends = slidingWindow(SENDS_PER_IP, WINDOW_MS)
const tooManySendsGlobally = slidingWindow(SENDS_GLOBAL, GLOBAL_WINDOW_MS)

function header(req: Req, name: string): string {
  const v = req.headers[name]
  return (Array.isArray(v) ? v[0] : v) ?? ''
}

/**
 * The caller's address. Vercel's edge overwrites these headers, so they can't
 * be forged by the client; the value is still shape-checked so a junk header
 * can never become a rate-limit key or land in the email.
 */
function clientIp(req: Req): string {
  const raw = header(req, 'x-vercel-forwarded-for') || header(req, 'x-real-ip') || header(req, 'x-forwarded-for')
  const ip = raw.split(',')[0]!.trim()
  return /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : 'unknown'
}

/**
 * Browsers attach Origin to every cross-site POST. Rejecting a foreign one
 * stops other websites from driving this endpoint with a visitor's browser.
 * Non-browser clients send no Origin; they're handled by the layers below.
 */
function isSameOrigin(req: Req): boolean {
  if (header(req, 'sec-fetch-site') === 'cross-site') return false
  const origin = header(req, 'origin')
  if (!origin) return true
  let originHost: string
  try {
    originHost = new URL(origin).host.toLowerCase()
  } catch {
    return false // "null" or malformed
  }
  const ours = [
    header(req, 'host'),
    header(req, 'x-forwarded-host'),
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]
  return ours.some((h) => !!h && h.toLowerCase() === originHost)
}

// Deliberately stricter than RFC 5322: one address, no display names, quotes,
// commas, angle brackets or whitespace — nothing that could add a second
// recipient or a header when the value is used as Reply-To.
const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/

// C0/C1 control characters plus the Unicode line/paragraph separators and
// bidi overrides — anything that can start a new line or reorder text.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g
const CONTROL_CHARS_KEEP_NEWLINES = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g

/** Collapse to one printable line — safe for a subject or a header. */
const singleLine = (s: string) => s.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim()

/** Keep newlines and tabs, drop every other control character. */
const multiLine = (s: string) => s.replace(/\r\n?/g, '\n').replace(CONTROL_CHARS_KEEP_NEWLINES, '').trim()

// Cloudflare's published always-pass / always-fail test secrets. Fine for local
// dev, but a production deployment using one has no CAPTCHA at all.
const isTurnstileTestSecret = (s: string) => /^[123]x0{10,}AA$/.test(s)

async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  const body = new URLSearchParams({ secret, response: token })
  if (ip !== 'unknown') body.set('remoteip', ip)
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
    const data = (await r.json()) as { success?: boolean }
    return data.success === true
  } catch {
    return false // fail closed
  }
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')

  try {
    return await handle(req, res)
  } catch (err) {
    console.error('contact: unexpected error', err)
    return res.status(500).json({ ok: false, error: 'Something went wrong — please try again.' })
  }
}

async function handle(req: Req, res: Res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ ok: false, error: 'Method not allowed' })
  }

  if (!isSameOrigin(req)) return res.status(403).json({ ok: false, error: 'Forbidden' })

  // JSON only. A cross-site page can send text/plain or form bodies without a
  // CORS preflight; it cannot send application/json.
  if (!/^application\/json\b/i.test(header(req, 'content-type')))
    return res.status(415).json({ ok: false, error: 'Unsupported content type' })

  if (Number(header(req, 'content-length')) > MAX_BODY_BYTES)
    return res.status(413).json({ ok: false, error: 'Message too large.' })

  const ip = clientIp(req)

  // 1) Attempt limit — counts every request, so probing is throttled too.
  if (tooManyAttempts(ip)) return tooMany(res)

  let body: Record<string, unknown>
  try {
    const parsed = req.body // lazily parsed by the runtime; throws on bad JSON
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    body = parsed as Record<string, unknown>
  } catch {
    return res.status(400).json({ ok: false, error: 'Invalid request.' })
  }

  // Only strings are accepted; anything else (objects, arrays, numbers) is
  // treated as absent rather than coerced.
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const honeypot = str(body.company).trim() // hidden field; bots fill it
  // How long the dialog was open, measured by the browser on its own clock.
  // A duration rather than a timestamp, so a visitor whose clock disagrees
  // with ours is never mistaken for a bot. Must be a real number: no coercion.
  const elapsedMs = typeof body.elapsedMs === 'number' ? body.elapsedMs : NaN

  // 2) Honeypot — pretend success so bots don't learn they were caught.
  if (honeypot) return res.status(200).json({ ok: true })

  // 3) Timing trap — instant submits are bots. Silent success, same reason.
  //    (NaN — a missing or non-numeric value — fails the comparison too.)
  if (!(elapsedMs >= MIN_FILL_MS)) return res.status(200).json({ ok: true })

  // 4) Validation — the real trust boundary. Lengths are checked on the raw
  //    input first so oversized values are rejected before any other work.
  const rawName = str(body.name)
  const email = str(body.email).trim()
  const rawMessage = str(body.message)
  const token = str(body.turnstileToken)
  if (rawName.length > MAX_NAME * 2 || rawMessage.length > MAX_MESSAGE * 2)
    return res.status(400).json({ ok: false, error: 'Please shorten your message.' })

  const name = singleLine(rawName)
  const message = multiLine(rawMessage)
  if (!name || name.length > MAX_NAME) return res.status(400).json({ ok: false, error: 'Please enter your name.' })
  if (!email || email.length > MAX_EMAIL || !EMAIL_RE.test(email))
    return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' })
  if (message.length < 2 || message.length > MAX_MESSAGE)
    return res.status(400).json({ ok: false, error: 'Please enter a message.' })
  if (!token || token.length > MAX_TOKEN)
    return res.status(400).json({ ok: false, error: 'Verification failed — please try again.' })

  const apiKey = process.env.RESEND_API_KEY
  const to = process.env.CONTACT_TO_EMAIL
  const secret = process.env.TURNSTILE_SECRET_KEY
  const from = process.env.CONTACT_FROM || "Amelia's Flight <onboarding@resend.dev>"
  if (!apiKey || !to || !secret) {
    console.error('contact: missing RESEND_API_KEY, CONTACT_TO_EMAIL or TURNSTILE_SECRET_KEY')
    return res.status(500).json({ ok: false, error: 'The form is not configured yet.' })
  }
  if (process.env.VERCEL_ENV === 'production' && isTurnstileTestSecret(secret)) {
    console.error('contact: TURNSTILE_SECRET_KEY is a Cloudflare test key — refusing to run without a real CAPTCHA')
    return res.status(500).json({ ok: false, error: 'The form is not configured yet.' })
  }

  // 5) Send limits — per IP, then a global ceiling so a distributed burst
  //    can't drain the mail quota or flood the inbox.
  if (tooManySends(ip)) return tooMany(res)

  // 6) Turnstile (CAPTCHA) — verified server-side, single use.
  if (!(await verifyTurnstile(secret, token, ip)))
    return res.status(400).json({ ok: false, error: 'Verification failed — please try again.' })

  if (tooManySendsGlobally('all')) {
    console.error('contact: global send ceiling reached')
    return tooMany(res)
  }

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: email,
        subject: `New message from ${name} — Amelia's Flight`,
        // Plain text only: nothing a sender types is ever rendered as HTML.
        text: `From: ${name} <${email}>\nIP: ${ip}\n\n${message}`,
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
    if (!r.ok) {
      console.error('contact: resend error', r.status, (await r.text()).slice(0, 500))
      return res.status(502).json({ ok: false, error: 'Could not send your message — please try again.' })
    }
  } catch (err) {
    console.error('contact: send failed', err instanceof Error ? err.message : err)
    return res.status(502).json({ ok: false, error: 'Could not send your message — please try again.' })
  }

  return res.status(200).json({ ok: true })
}

function tooMany(res: Res) {
  res.setHeader('Retry-After', String(Math.ceil(WINDOW_MS / 1000)))
  return res.status(429).json({ ok: false, error: 'Too many messages — please try again later.' })
}
