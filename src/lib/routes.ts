import type { View } from '../App'

/**
 * Single source of truth for the site's routes. Each view maps to a real URL
 * path so every section is independently linkable, crawlable, and indexable.
 * Nav labels and per-page <title>/description live here too, so navigation,
 * document metadata, and the sitemap all stay in sync.
 */
export interface RouteMeta {
  view: View
  path: string
  /** Nav label. */
  label: string
  /** Document <title> for the page. */
  title: string
  /** <meta name="description"> for the page. */
  description: string
}

export const ROUTES: RouteMeta[] = [
  {
    view: 'flight',
    path: '/',
    label: 'The Flight',
    title: "Amelia's Flight — The 1937 World Flight",
    description:
      "A tribute visualizing Amelia Earhart's 1937 around-the-world flight, told leg by leg on a rotating globe.",
  },
  {
    view: 'records',
    path: '/records',
    label: 'The Records',
    title: "The Records — Amelia's Flight",
    description:
      "The aviation records Amelia Earhart set before 1937 — the firsts, the distances, and the altitudes that made her the most famous flyer of her era.",
  },
  {
    view: 'pilots',
    path: '/pilots',
    label: 'The Pilots',
    title: "The Pilots — Amelia's Flight",
    description:
      'Amelia Earhart and navigator Fred Noonan — the two aviators aboard the Lockheed Electra on the 1937 world flight.',
  },
  {
    view: 'electra',
    path: '/plane',
    label: 'The Plane',
    title: "The Plane — Amelia's Flight",
    description:
      "The Lockheed Model 10-E Electra — the twin-engined aircraft Amelia Earhart flew on her 1937 attempt to circle the globe.",
  },
  {
    view: 'island',
    path: '/island',
    label: 'The Island',
    title: "The Island — Amelia's Flight",
    description:
      'Howland Island — the tiny, remote Pacific speck Amelia Earhart was aiming for on the final, fatal leg of the world flight.',
  },
  {
    view: 'lasthours',
    path: '/last-hours',
    label: 'The Last Hours',
    title: "The Last Hours — Amelia's Flight",
    description:
      "The final radio transmissions between Amelia Earhart and the Coast Guard cutter Itasca, minute by minute, on the morning of July 2, 1937.",
  },
  {
    view: 'archives',
    path: '/archives',
    label: 'The Archives',
    title: "The Archives — Amelia's Flight",
    description:
      'Original Smithsonian and U.S. Navy photographic scans of Howland Island and the search, front and back.',
  },
  {
    view: 'theories',
    path: '/theories',
    label: 'The Theories',
    title: "The Theories — Amelia's Flight",
    description:
      "The leading theories about what happened to Amelia Earhart and Fred Noonan after the last radio call — crash-and-sink, Gardner Island, and more.",
  },
]

const HOME = ROUTES[0]

/** Resolve a URL pathname to a view, tolerating a trailing slash. Unknown paths fall back to the home view. */
export function viewForPath(pathname: string): View {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  return ROUTES.find((r) => r.path === normalized)?.view ?? HOME.view
}

/** The URL path for a view. */
export function pathForView(view: View): string {
  return (ROUTES.find((r) => r.view === view) ?? HOME).path
}

/** Full route metadata for a view (title, description, label, path). */
export function metaForView(view: View): RouteMeta {
  return ROUTES.find((r) => r.view === view) ?? HOME
}
