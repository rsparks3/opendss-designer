// The map wizard's arithmetic: which elements need a place of their own,
// laying them out around a site from the one-line drawing or from the line
// lengths, and measuring lines on the map to compare with their lengths.
//
// Everything here works in *local metres* east and north of the site anchor
// (an equirectangular projection about it, which is exact enough across a
// facility a few kilometres wide) and converts to longitude and latitude at
// the end. The caller turns those into the circuit's own coordinate system.

import type { AppEdge, AppNode } from '../store/circuitStore'

export interface LonLat {
  lon: number
  lat: number
}

export interface Local {
  /** Metres east of the anchor. */
  e: number
  /** Metres north of the anchor. */
  n: number
}

const R = 6371008.8
const RAD = Math.PI / 180

export function toLocal(p: LonLat, anchor: LonLat): Local {
  return {
    e: (p.lon - anchor.lon) * RAD * R * Math.cos(anchor.lat * RAD),
    n: (p.lat - anchor.lat) * RAD * R,
  }
}

export function fromLocal(p: Local, anchor: LonLat): LonLat {
  return {
    lon: anchor.lon + p.e / (R * Math.cos(anchor.lat * RAD)) / RAD,
    lat: anchor.lat + p.n / R / RAD,
  }
}

/** Great-circle distance in metres. */
export function haversine(a: LonLat, b: LonLat): number {
  const dLat = (b.lat - a.lat) * RAD
  const dLon = (b.lon - a.lon) * RAD
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function routeLength(pts: LonLat[]): number {
  let d = 0
  for (let i = 1; i < pts.length; i++) d += haversine(pts[i - 1], pts[i])
  return d
}

/** Metres per unit of an OpenDSS line length; null when the unit is unknown. */
export const METRES_PER: Record<string, number> = {
  km: 1000,
  m: 1,
  mi: 1609.344,
  kft: 304.8,
  ft: 0.3048,
  in: 0.0254,
  cm: 0.01,
  mm: 0.001,
}

/** A line's entered length in metres, or null (no length, or units "none"). */
export function lineMetres(params: Record<string, unknown>): number | null {
  const len = Number(params.length)
  const per = METRES_PER[String(params.units ?? '').toLowerCase()]
  return Number.isFinite(len) && len > 0 && per ? len * per : null
}

// --- what gets a place of its own -------------------------------------------

const SKIP = new Set(['note', 'zone'])
const SHUNT = new Set(['load', 'capacitor', 'generator', 'pvsystem', 'storage'])
const EQUIPMENT = new Set(['transformer', 'regulator', 'vsource'])

/** The elements the wizard places: every busbar, every element a line ends
 *  on, and the equipment that stands somewhere (transformers, regulators,
 *  the source). Breakers and fuses between them sit midway on the map, and
 *  loads, capacitors and DER fan out around what they hang from -- the map
 *  already does that for an imported circuit. Any other element can still
 *  be pinned by hand. */
export function placeTargets(nodes: AppNode[], edges: AppEdge[]): string[] {
  const lineEnds = new Set<string>()
  for (const e of edges) {
    if (e.type === 'line') {
      lineEnds.add(e.source)
      lineEnds.add(e.target)
    }
  }
  return nodes
    .filter((n) => {
      const t = n.type ?? ''
      if (SKIP.has(t) || SHUNT.has(t)) return false
      return t === 'busbar' || EQUIPMENT.has(t) || lineEnds.has(n.id)
    })
    .map((n) => n.id)
}

/** Can this element be placed on the map at all (pinned)? */
export const pinnable = (n: AppNode) => !SKIP.has(n.type ?? '')

// --- layout from the one-line ------------------------------------------------

interface XY {
  x: number
  y: number
}

/** One-line positions in "north up" form: x east, y north (the canvas's y
 *  runs down the screen). Centres of the nodes where React Flow measured them. */
function drawn(n: AppNode): XY {
  const w = n.measured?.width ?? 0
  const h = n.measured?.height ?? 0
  return { x: n.position.x + w / 2, y: -(n.position.y + h / 2) }
}

export interface OneLineOptions {
  /** How wide the drawing should be on the ground, in metres. */
  spanMetres: number
  /** Turn the drawing clockwise by this many degrees. */
  rotationDeg: number
}

/** Lay `ids` out as the one-line drawing, scaled to `spanMetres` and turned
 *  by `rotationDeg`. With two or more elements already placed, the drawing is
 *  instead fitted (scale, turn and shift) to where those are, so the new
 *  places land around them; with one, the drawing is shifted to it. Returns
 *  the new places only, in local metres. */
export function layoutFromOneLine(
  nodes: AppNode[],
  ids: string[],
  fixed: Map<string, Local>,
  opts: OneLineOptions,
): Map<string, Local> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const all = [...new Set([...ids, ...fixed.keys()])].filter((id) => byId.has(id))
  const pts = new Map(all.map((id) => [id, drawn(byId.get(id)!)]))
  const anchored = [...fixed.keys()].filter((id) => pts.has(id))
  let map: (p: XY) => Local
  if (anchored.length >= 2) {
    map = similarity(anchored.map((id) => pts.get(id)!), anchored.map((id) => fixed.get(id)!))
  } else {
    // The width asked for is the whole drawing's, whatever is placed now.
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const p of nodes.filter((n) => !SKIP.has(n.type ?? '')).map(drawn)) {
      x0 = Math.min(x0, p.x)
      x1 = Math.max(x1, p.x)
      y0 = Math.min(y0, p.y)
      y1 = Math.max(y1, p.y)
    }
    const extent = Math.max(x1 - x0, y1 - y0, 1e-9)
    const s = opts.spanMetres / extent
    const a = -opts.rotationDeg * RAD
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    const c = anchored.length === 1 ? pts.get(anchored[0])! : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }
    const at = anchored.length === 1 ? fixed.get(anchored[0])! : { e: 0, n: 0 }
    map = (p) => {
      const dx = (p.x - c.x) * s
      const dy = (p.y - c.y) * s
      return { e: at.e + dx * cos - dy * sin, n: at.n + dx * sin + dy * cos }
    }
  }
  const out = new Map<string, Local>()
  for (const id of ids) {
    if (fixed.has(id) || !pts.has(id)) continue
    out.set(id, map(pts.get(id)!))
  }
  return out
}

/** The least-squares similarity transform (scale, rotation, shift; no
 *  reflection) carrying `from` onto `to`. */
function similarity(from: XY[], to: Local[]): (p: XY) => Local {
  const n = from.length
  let fx = 0
  let fy = 0
  let te = 0
  let tn = 0
  for (let i = 0; i < n; i++) {
    fx += from[i].x / n
    fy += from[i].y / n
    te += to[i].e / n
    tn += to[i].n / n
  }
  let a = 0
  let b = 0
  let d = 0
  for (let i = 0; i < n; i++) {
    const x = from[i].x - fx
    const y = from[i].y - fy
    const e = to[i].e - te
    const m = to[i].n - tn
    a += x * e + y * m
    b += x * m - y * e
    d += x * x + y * y
  }
  if (d < 1e-12) return () => ({ e: te, n: tn })
  const ca = a / d
  const sb = b / d
  return (p) => {
    const x = p.x - fx
    const y = p.y - fy
    return { e: te + ca * x - sb * y, n: tn + sb * x + ca * y }
  }
}

// --- layout from line lengths ------------------------------------------------

/** How far apart things in one site (a switchgear lineup, a substation: what
 *  wires join with no line between) stand on the map, in metres. */
const SITE_METRES = 6
/** A line with no usable length counts as this long. */
const DEFAULT_LINE_METRES = 100
/** Above this many sites the all-pairs layout is too slow for a click. */
export const MAX_LENGTH_LAYOUT = 600

/** Lay `ids` out so the straight distance between places is close to the
 *  length of cable between them. Elements joined with no line between them
 *  form one *site*, kept together; the sites are spaced by stress
 *  majorization over the cable distances, started from the one-line so the
 *  result keeps its general shape, and each site's members keep their
 *  one-line arrangement around it, a few metres apart. Places in `fixed`
 *  stay where they are and hold their site there. Returns the new places
 *  only, in local metres. */
export function layoutFromLengths(
  nodes: AppNode[],
  edges: AppEdge[],
  ids: string[],
  fixed: Map<string, Local>,
  opts: OneLineOptions,
  iterations = 500,
): Map<string, Local> {
  const order = [...new Set([...ids, ...fixed.keys()])]
  if (!order.length) return new Map()

  // Sites: union over every connection that is not a line.
  const parent = new Map<string, string>()
  const find = (a: string): string => {
    let r = a
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!
    let x = a
    while (x !== r) {
      const next = parent.get(x) ?? r
      parent.set(x, r)
      x = next
    }
    return r
  }
  for (const n of nodes) parent.set(n.id, n.id)
  for (const e of edges) {
    if (e.type === 'line' || !parent.has(e.source) || !parent.has(e.target)) continue
    parent.set(find(e.source), find(e.target))
  }
  const siteOf = new Map(order.map((id) => [id, find(id)]))
  const sites = [...new Set(siteOf.values())]
  const siteIndex = new Map(sites.map((s, i) => [s, i]))
  const n = sites.length

  // Cable distance between sites.
  const adj = new Map<string, { to: string; w: number }[]>()
  for (const e of edges) {
    if (e.type !== 'line' || e.data?.params.reactor === true) continue
    const a = find(e.source)
    const b = find(e.target)
    if (a === b) continue
    const w = lineMetres(e.data?.params ?? {}) ?? DEFAULT_LINE_METRES
    for (const [x, y] of [[a, b], [b, a]]) {
      const list = adj.get(x)
      if (list) list.push({ to: y, w })
      else adj.set(x, [{ to: y, w }])
    }
  }
  const dist: number[][] = sites.map((s) => {
    const d = dijkstra(s, adj)
    return sites.map((o) => d.get(o) ?? Infinity)
  })
  let far = 0
  for (const row of dist) for (const v of row) if (Number.isFinite(v)) far = Math.max(far, v)
  far = Math.max(far * 1.5, DEFAULT_LINE_METRES * 3)

  // Start from the one-line, scaled to about the cable span.
  const span = Math.max(1, Math.min(far / 1.5, opts.spanMetres))
  const start = layoutFromOneLine(nodes, order, fixed, { ...opts, spanMetres: span })
  const startOf = (id: string) => fixed.get(id) ?? start.get(id) ?? { e: 0, n: 0 }
  const members: string[][] = sites.map(() => [])
  for (const id of order) members[siteIndex.get(siteOf.get(id)!)!].push(id)
  const mean = (pts: Local[]): Local => ({
    e: pts.reduce((s, p) => s + p.e, 0) / pts.length,
    n: pts.reduce((s, p) => s + p.n, 0) / pts.length,
  })
  const pinned = members.map((m) => m.some((id) => fixed.has(id)))
  const pos: Local[] = members.map((m, i) =>
    pinned[i] ? mean(m.filter((id) => fixed.has(id)).map((id) => fixed.get(id)!)) : mean(m.map(startOf)),
  )

  // SMACOF-style localized updates (Gansner, Koren & North 2004).
  for (let it = 0; it < iterations && n > 1; it++) {
    let moved = 0
    for (let i = 0; i < n; i++) {
      if (pinned[i]) continue
      let se = 0
      let sn = 0
      let sw = 0
      for (let j = 0; j < n; j++) {
        if (i === j) continue
        const dij = Math.max(Number.isFinite(dist[i][j]) ? dist[i][j] : far, 1)
        const w = 1 / (dij * dij)
        let de = pos[i].e - pos[j].e
        let dn = pos[i].n - pos[j].n
        let len = Math.hypot(de, dn)
        if (len < 1e-6) {
          // two sites on one spot: part them along something fixed
          de = Math.cos(i + j)
          dn = Math.sin(i + j)
          len = 1
        }
        se += w * (pos[j].e + (dij * de) / len)
        sn += w * (pos[j].n + (dij * dn) / len)
        sw += w
      }
      const e = se / sw
      const m = sn / sw
      moved = Math.max(moved, Math.hypot(e - pos[i].e, m - pos[i].n))
      pos[i] = { e, n: m }
    }
    if (moved < 0.01) break
  }

  // Each site's members around it, in their one-line arrangement, shrunk
  // to a few metres apart.
  const out = new Map<string, Local>()
  members.forEach((m, i) => {
    const free = m.filter((id) => !fixed.has(id))
    if (!free.length) return
    const c = mean(m.map(startOf))
    const reach = Math.max(1e-9, ...m.map((id) => Math.hypot(startOf(id).e - c.e, startOf(id).n - c.n)))
    const radius = SITE_METRES * Math.max(1, Math.sqrt(m.length))
    const k = Math.min(1, radius / reach)
    for (const id of free) {
      const p = startOf(id)
      out.set(id, { e: pos[i].e + (p.e - c.e) * k, n: pos[i].n + (p.n - c.n) * k })
    }
  })
  return out
}

function dijkstra(from: string, adj: Map<string, { to: string; w: number }[]>): Map<string, number> {
  // Circuits here are a few hundred elements: a sorted frontier is plenty.
  const d = new Map<string, number>([[from, 0]])
  const done = new Set<string>()
  const open: [number, string][] = [[0, from]]
  while (open.length) {
    let k = 0
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[k][0]) k = i
    const [du, u] = open[k]
    open.splice(k, 1)
    if (done.has(u)) continue
    done.add(u)
    for (const { to, w } of adj.get(u) ?? []) {
      const nd = du + w
      if (nd < (d.get(to) ?? Infinity)) {
        d.set(to, nd)
        open.push([nd, to])
      }
    }
  }
  return d
}

// --- lengths on the map ------------------------------------------------------

export interface LengthRow {
  id: string
  name: string
  /** Entered length in metres; null when it has none or no units. */
  enteredM: number | null
  /** Distance along the map route (bends included), metres. */
  mapM: number
  /** The line's own units, for writing the map length back. */
  units: string
  /** The map length in those units, rounded sensibly. */
  mapInUnits: number
}

/** Every line with both ends on the map: its entered length against the
 *  distance along its route. `lonLatOf` gives an element's place (own or
 *  derived) and `routeOf` the line's bends, both in longitude and latitude. */
export function lengthTable(
  edges: AppEdge[],
  lonLatOf: (id: string) => LonLat | null,
  routeOf: (e: AppEdge) => LonLat[],
): LengthRow[] {
  const rows: LengthRow[] = []
  for (const e of edges) {
    if (e.type !== 'line') continue
    const a = lonLatOf(e.source)
    const b = lonLatOf(e.target)
    if (!a || !b) continue
    const p = e.data?.params ?? {}
    // A series reactor is a line edge in ohms, with no length to compare.
    if (p.reactor === true) continue
    const mapM = routeLength([a, ...routeOf(e), b])
    const units = METRES_PER[String(p.units ?? '').toLowerCase()] ? String(p.units).toLowerCase() : 'm'
    const inUnits = mapM / METRES_PER[units]
    rows.push({
      id: e.id,
      name: String(p.name ?? e.id),
      enteredM: lineMetres(p),
      mapM,
      units,
      mapInUnits: roundLength(inUnits),
    })
  }
  return rows
}

/** Three significant figures, never fewer decimals than a metre needs. */
export function roundLength(v: number): number {
  if (!v) return 0
  const digits = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(v))))
  const f = 10 ** Math.min(digits, 6)
  return Math.round(v * f) / f
}
