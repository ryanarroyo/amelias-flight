import { useEffect, useState } from 'react'
import Nav from './components/Nav'
import FlightPage from './components/FlightPage'
import RecordsPage from './components/RecordsPage'
import PilotsPage from './components/PilotsPage'
import ElectraPage from './components/ElectraPage'
import IslandPage from './components/IslandPage'
import RadioLogPage from './components/RadioLogPage'
import TheoriesPage from './components/TheoriesPage'
import ArchivesPage from './components/ArchivesPage'
import { metaForView, pathForView, viewForPath, SITE_ORIGIN } from './lib/routes'

export type View = 'flight' | 'records' | 'pilots' | 'electra' | 'island' | 'lasthours' | 'theories' | 'archives'

/** Set the `content`/`href` of a single head tag matched by selector, if present. */
function setMeta(selector: string, attr: 'content' | 'href', value: string) {
  document.querySelector(selector)?.setAttribute(attr, value)
}

/**
 * Reflect the active view in the document title, description, canonical, and
 * social (Open Graph / Twitter) tags. The prerendered HTML already carries the
 * correct tags on first load; this keeps them right during in-app navigation,
 * where there is no page reload.
 */
function applyDocumentMeta(view: View) {
  const meta = metaForView(view)
  const url = SITE_ORIGIN + meta.path

  document.title = meta.title
  setMeta('meta[name="description"]', 'content', meta.description)
  setMeta('link[rel="canonical"]', 'href', url)

  setMeta('meta[property="og:title"]', 'content', meta.title)
  setMeta('meta[property="og:description"]', 'content', meta.description)
  setMeta('meta[property="og:url"]', 'content', url)

  setMeta('meta[name="twitter:title"]', 'content', meta.title)
  setMeta('meta[name="twitter:description"]', 'content', meta.description)
}

const rootStyle: React.CSSProperties = {
  fontFamily: "'IBM Plex Sans',system-ui,sans-serif",
  color: '#1c1b18',
  background: '#F6F4EF',
  minHeight: '100vh',
  WebkitFontSmoothing: 'antialiased',
}

export default function App() {
  const [view, setViewState] = useState<View>(() => viewForPath(window.location.pathname))

  const setView = (v: View) => {
    if (v === view) return
    setViewState(v)
    // Push a real URL so every view is linkable, shareable, and back/forward works.
    window.history.pushState({ view: v }, '', pathForView(v))
    try {
      window.scrollTo(0, 0)
    } catch {
      /* noop */
    }
  }

  // Sync the view when the user navigates with the browser back/forward buttons.
  useEffect(() => {
    const onPopState = () => setViewState(viewForPath(window.location.pathname))
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // Keep the document title/description/canonical and scroll position in sync with the view.
  useEffect(() => {
    applyDocumentMeta(view)
    try {
      window.scrollTo(0, 0)
    } catch {
      /* noop */
    }
  }, [view])

  return (
    <div style={rootStyle}>
      <Nav view={view} setView={setView} />
      {view === 'flight' && <FlightPage />}
      {view === 'records' && <RecordsPage />}
      {view === 'pilots' && <PilotsPage />}
      {view === 'electra' && <ElectraPage />}
      {view === 'island' && <IslandPage />}
      {view === 'lasthours' && <RadioLogPage />}
      {view === 'theories' && <TheoriesPage />}
      {view === 'archives' && <ArchivesPage />}
    </div>
  )
}
