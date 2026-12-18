import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The security headers live in vercel.json (that's what production serves).
// `vite preview` replays them so the Content-Security-Policy can be exercised
// locally against the real build. They are not applied to the dev server,
// whose hot-reload client needs inline scripts and websockets.
type VercelConfig = { headers?: { source: string; headers: { key: string; value: string }[] }[] }
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as VercelConfig
const siteHeaders = Object.fromEntries(
  (vercel.headers?.find((h) => h.source === '/(.*)')?.headers ?? []).map((h) => [h.key, h.value]),
)

// world-atlas ships a large JSON; allow importing it as a module.
export default defineConfig({
  plugins: [react()],
  preview: { headers: siteHeaders },
})
