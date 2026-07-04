// Post-build step: generate a static HTML file per route from dist/index.html,
// with the <title>, description, canonical, and Open Graph / Twitter tags baked
// in for that page. Social scrapers and search crawlers that don't run our JS
// then get correct per-page metadata on first byte. The SPA still boots from
// each file and takes over client-side.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(root, 'dist')

const { origin, routes } = JSON.parse(readFileSync(join(root, 'src/lib/routes.data.json'), 'utf8'))
const template = readFileSync(join(distDir, 'index.html'), 'utf8')

const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Replace the value captured between the two groups of `re` with `value`. Warns if the tag isn't found. */
function replaceTag(html, re, value, label) {
  if (!re.test(html)) {
    console.warn(`  ! prerender: could not find ${label} tag to replace`)
    return html
  }
  const escaped = escapeHtml(value)
  return html.replace(re, (_m, p1, p2) => p1 + escaped + p2)
}

function renderPage(route) {
  const url = origin + route.path
  let html = template

  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(route.title)}</title>`)
  html = replaceTag(html, /(<meta\s+name="description"\s+content=")[^"]*(")/, route.description, 'description')
  html = replaceTag(html, /(<link\s+rel="canonical"\s+href=")[^"]*(")/, url, 'canonical')
  html = replaceTag(html, /(<meta\s+property="og:title"\s+content=")[^"]*(")/, route.title, 'og:title')
  html = replaceTag(html, /(<meta\s+property="og:description"\s+content=")[^"]*(")/, route.description, 'og:description')
  html = replaceTag(html, /(<meta\s+property="og:url"\s+content=")[^"]*(")/, url, 'og:url')
  html = replaceTag(html, /(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, route.title, 'twitter:title')
  html = replaceTag(html, /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, route.description, 'twitter:description')

  return html
}

let count = 0
for (const route of routes) {
  if (route.path === '/') continue // home is index.html, already correct
  const slug = route.path.replace(/^\//, '')
  const file = join(distDir, `${slug}.html`)
  writeFileSync(file, renderPage(route))
  console.log(`  prerendered ${slug}.html  (${route.path})`)
  count++
}
console.log(`Prerendered ${count} route page(s).`)
