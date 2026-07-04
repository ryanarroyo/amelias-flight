import type { CSSProperties, MouseEvent } from 'react'
import type { View } from '../App'
import { ROUTES, pathForView } from '../lib/routes'

const navStyle: CSSProperties = {
  position: 'fixed',
  top: 0,
  left: 0,
  right: 0,
  zIndex: 60,
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: '14px clamp(18px,4vw,40px)',
  background: 'rgba(246,244,239,0.72)',
  backdropFilter: 'blur(10px)',
  WebkitBackdropFilter: 'blur(10px)',
  borderBottom: '1px solid rgba(28,27,24,0.08)',
}

const btnBase: CSSProperties = {
  appearance: 'none',
  border: 0,
  background: 'none',
  font: 'inherit',
  cursor: 'pointer',
  fontFamily: "'IBM Plex Mono',monospace",
  fontSize: 11,
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
  color: '#1c1b18',
  textDecoration: 'none',
  padding: '6px 2px',
  position: 'relative',
}

const underline: CSSProperties = {
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: -2,
  height: 1.5,
  background: '#B23A33',
}

/** True for clicks the browser should handle natively (new tab, etc.), so we don't hijack them. */
function isModifiedClick(e: MouseEvent) {
  return e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
}

function NavLink({
  label,
  href,
  active,
  onNavigate,
}: {
  label: string
  href: string
  active: boolean
  onNavigate: () => void
}) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      onClick={(e) => {
        if (isModifiedClick(e)) return
        e.preventDefault()
        onNavigate()
      }}
      style={btnBase}
    >
      {label}
      {active && <span style={underline} />}
    </a>
  )
}

export default function Nav({ view, setView }: { view: View; setView: (v: View) => void }) {
  return (
    <nav style={navStyle}>
      <a
        href={pathForView('flight')}
        aria-label="Amelia's Flight — home"
        onClick={(e) => {
          if (isModifiedClick(e)) return
          e.preventDefault()
          setView('flight')
        }}
        style={{ textDecoration: 'none', color: 'inherit', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 9 }}
      >
        <img src="/logo.png" alt="Amelia's Flight logo" style={{ height: 44, width: 'auto', display: 'block' }} />
        <span style={{ fontFamily: "'Newsreader',serif", fontSize: 17, letterSpacing: '0.01em' }}>Amelia's Flight</span>
      </a>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px 16px' }}>
        {ROUTES.map((r) => (
          <NavLink
            key={r.view}
            label={r.label}
            href={r.path}
            active={view === r.view}
            onNavigate={() => setView(r.view)}
          />
        ))}
      </div>
    </nav>
  )
}
