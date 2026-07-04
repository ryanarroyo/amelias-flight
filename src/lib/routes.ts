import type { View } from '../App'
import routesData from './routes.data.json'

/**
 * Single source of truth for the site's routes lives in routes.data.json, so
 * the app, the per-page document metadata, the build-time prerender, and the
 * sitemap all stay in sync. This module adds types and lookup helpers on top.
 */
export interface RouteMeta {
  view: View
  path: string
  /** Nav label. */
  label: string
  /** Document <title> and og:title for the page. */
  title: string
  /** <meta name="description"> and og:description for the page. */
  description: string
}

/** Absolute site origin, used to build canonical and og:url values. */
export const SITE_ORIGIN: string = routesData.origin

export const ROUTES: RouteMeta[] = routesData.routes as RouteMeta[]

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
