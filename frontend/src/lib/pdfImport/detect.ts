// Reading a scanned one-line diagram: the straight lines, what they join, and
// the symbols that sit in the gaps between them.
//
// A scanned drawing has no geometry to read out, only pixels. But a one-line
// is drawn to a strict grammar, and most of it survives a simple reading:
//
//   * conductors are long, thin, exactly horizontal or vertical runs of ink;
//   * a conductor that others tee into is a bus;
//   * a device (breaker, transformer, fused switch) is a *gap* between two
//     collinear conductor ends, with a small symbol drawn in it;
//   * a conductor that simply stops ends in an arrowhead (a feeder to a panel
//     drawn elsewhere), a machine, or a ground;
//   * a closed rectangle with three conductors into it is a transfer switch.
//
// Nothing here knows what the symbols *look* like beyond a few measurements
// of the ink in a gap, so every classification is a guess with a confidence,
// and the wizard's review step is where a person settles it. No dependency,
// no network: plain arithmetic over a bitmap, so it runs in a worker or a
// unit test alike.
//
// This file imports nothing so that it can be run on its own.

/** One byte per pixel: 1 is ink. */
export interface Bitmap {
  w: number
  h: number
  ink: Uint8Array
}

/** A straight conductor: spans `a..b` along its axis at `c` across it. */
export interface Seg {
  o: 'h' | 'v'
  a: number
  b: number
  c: number
  /** Stroke thickness in pixels. */
  t: number
}

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export type DeviceKind = 'breaker' | 'transformer' | 'fuse' | 'switch' | 'unknown'
export type TerminalKind = 'feeder' | 'generator' | 'source' | 'ground' | 'open'

/** A symbol in the gap between two conductor ends. */
export interface DraftDevice {
  id: string
  kind: DeviceKind
  /** 0..1: how sure the reading is. */
  confidence: number
  o: 'h' | 'v'
  /** The gap, in bitmap pixels. */
  box: Box
  /** The nets at its two ends: up/left first. */
  nets: [number, number]
}

/** Where a conductor stops without meeting anything. */
export interface DraftTerminal {
  id: string
  kind: TerminalKind
  confidence: number
  x: number
  y: number
  /** Which way the conductor was heading when it stopped. */
  dir: 'up' | 'down' | 'left' | 'right'
  net: number
  /** The symbol's extent, when there is one. */
  box: Box
}

/** A closed rectangle that conductors run into. */
export interface DraftSwitchBox {
  id: string
  box: Box
  /** Nets entering it, by the side they enter on. */
  ports: { side: 'top' | 'bottom' | 'left' | 'right'; net: number; x: number; y: number }[]
}

/** A keynote on a conductor: a numbered hexagon on a short leader, tying
 *  the conductor to a line of the sheet's notes (its size and conduit). */
export interface DraftTag {
  id: string
  /** Where the leader meets the conductor. */
  x: number
  y: number
  net: number
  /** The hexagon. */
  box: Box
}

/** Conductors that are one electrical node. */
export interface DraftNet {
  id: number
  segs: Seg[]
  /** The segment others tee into, when there is one: drawn as a busbar. */
  bus: Seg | null
}

export interface Draft {
  dpi: number
  w: number
  h: number
  nets: DraftNet[]
  devices: DraftDevice[]
  terminals: DraftTerminal[]
  switches: DraftSwitchBox[]
  tags: DraftTag[]
  /** Every conductor found, for the overlay and for blanking before OCR. */
  segs: Seg[]
}

export interface DetectOptions {
  /** Pixels per inch of the bitmap, on the original sheet. */
  dpi: number
}

// --- pixels --------------------------------------------------------------------

/** Ink is dark *and* colourless: a review stamp, a highlighter or a coloured
 *  logo scanned in with the sheet is not part of the drawing. */
export function binarize(px: ArrayLike<number>, w: number, h: number, channels: 3 | 4 = 4): Bitmap {
  const ink = new Uint8Array(w * h)
  for (let i = 0, p = 0; i < w * h; i++, p += channels) {
    const r = px[p]
    const g = px[p + 1]
    const b = px[p + 2]
    const hi = r > g ? (r > b ? r : b) : g > b ? g : b
    if (hi < 140) ink[i] = 1
  }
  return { w, h, ink }
}

const at = (bm: Bitmap, x: number, y: number): number =>
  x < 0 || y < 0 || x >= bm.w || y >= bm.h ? 0 : bm.ink[y * bm.w + x]

/** Ink pixels in a rectangle (clipped to the bitmap). */
export function inkIn(bm: Bitmap, b: Box): number {
  const x0 = Math.max(0, Math.floor(b.x0))
  const x1 = Math.min(bm.w - 1, Math.ceil(b.x1))
  const y0 = Math.max(0, Math.floor(b.y0))
  const y1 = Math.min(bm.h - 1, Math.ceil(b.y1))
  let n = 0
  for (let y = y0; y <= y1; y++) {
    const row = y * bm.w
    for (let x = x0; x <= x1; x++) n += bm.ink[row + x]
  }
  return n
}

// --- straight lines ------------------------------------------------------------

interface Growing {
  a: number
  b: number
  first: number
  last: number
}

/** Long thin runs of ink along one axis. `get(along, across)` reads a pixel,
 *  so the same loop finds horizontals and, transposed, verticals. */
function runs(
  nAlong: number,
  nAcross: number,
  get: (along: number, across: number) => number,
  minRun: number,
  minLen: number,
  maxThick: number,
  o: 'h' | 'v',
): Seg[] {
  const done: Growing[] = []
  let active: Growing[] = []
  for (let c = 0; c < nAcross; c++) {
    const here: [number, number][] = []
    let start = -1
    for (let i = 0; i <= nAlong; i++) {
      const on = i < nAlong && get(i, c) === 1
      if (on && start < 0) start = i
      else if (!on && start >= 0) {
        if (i - start >= minRun) here.push([start, i - 1])
        start = -1
      }
    }
    const next: Growing[] = []
    const used = new Set<Growing>()
    for (const [a, b] of here) {
      // A run continues the line in the row before when they overlap, or
      // abut: a scan a fraction of a degree off true steps a line by a
      // pixel part-way along, and the two halves are still one line.
      let into: Growing | null = null
      for (const g of active) {
        if (g.last !== c - 1 || used.has(g)) continue
        if (a <= g.b + 2 && b >= g.a - 2) {
          into = g
          break
        }
      }
      if (into) {
        into.a = Math.min(into.a, a)
        into.b = Math.max(into.b, b)
        into.last = c
        used.add(into)
        next.push(into)
      } else {
        next.push({ a, b, first: c, last: c })
      }
    }
    for (const g of active) if (!used.has(g)) done.push(g)
    active = next
  }
  done.push(...active)
  const out: Seg[] = []
  for (const g of done) {
    const t = g.last - g.first + 1
    if (g.b - g.a + 1 < minLen || t > maxThick) continue
    out.push({ o, a: g.a, b: g.b, c: (g.first + g.last) / 2, t })
  }
  return out
}

/** Join pieces of one line: collinear ones that touch end to end, and ones
 *  that overlap side by side (a thick bus on a scan a hair off true comes
 *  out as two or three staggered slivers). */
function mergeCollinear(segs: Seg[], tol: number): Seg[] {
  let list = segs.map((s) => ({ ...s, lo: s.c - s.t / 2, hi: s.c + s.t / 2 }))
  for (let changed = true; changed; ) {
    changed = false
    list.sort((p, q) => p.lo - q.lo || p.a - q.a)
    const out: typeof list = []
    for (const s of list) {
      const prev = out.find(
        (p) => s.lo <= p.hi + tol && s.hi >= p.lo - tol && s.a <= p.b + tol && s.b >= p.a - tol,
      )
      if (prev) {
        prev.a = Math.min(prev.a, s.a)
        prev.b = Math.max(prev.b, s.b)
        prev.lo = Math.min(prev.lo, s.lo)
        prev.hi = Math.max(prev.hi, s.hi)
        changed = true
      } else out.push(s)
    }
    list = out
  }
  return list.map((s) => ({ o: s.o, a: s.a, b: s.b, c: (s.lo + s.hi) / 2, t: s.hi - s.lo }))
}

export function findSegments(bm: Bitmap, dpi: number): Seg[] {
  const maxThick = Math.max(6, Math.round(0.09 * dpi))
  const hMin = Math.round(0.3 * dpi)
  const vMin = Math.round(0.2 * dpi)
  const h = runs(bm.w, bm.h, (i, c) => bm.ink[c * bm.w + i], Math.round(hMin / 3), hMin, maxThick, 'h')
  const v = runs(bm.h, bm.w, (i, c) => bm.ink[i * bm.w + c], Math.round(vMin / 2), vMin, maxThick, 'v')
  const keep = (s: Seg) => s.t <= maxThick * 1.5
  return [...mergeCollinear(h, 1).filter(keep), ...mergeCollinear(v, 1).filter(keep)]
}

// --- geometry helpers ----------------------------------------------------------

const endPoint = (s: Seg, end: 0 | 1): { x: number; y: number } => {
  const along = end === 0 ? s.a : s.b
  return s.o === 'h' ? { x: along, y: s.c } : { x: s.c, y: along }
}

/** Whether a horizontal and a vertical meet: at a corner, a tee or a cross. */
function meets(h: Seg, v: Seg, tol: number): boolean {
  return v.c >= h.a - tol && v.c <= h.b + tol && h.c >= v.a - tol && h.c <= v.b + tol
}

/** Each passes clean through the other: a crossing, connected only if the
 *  drafter put a dot on it. */
function crosses(h: Seg, v: Seg, margin: number): boolean {
  return v.c > h.a + margin && v.c < h.b - margin && h.c > v.a + margin && h.c < v.b - margin
}

/** A connection dot: a filled disc where two lines meet. */
function dotAt(bm: Bitmap, x: number, y: number, dpi: number): boolean {
  const r = Math.max(3, Math.round(0.028 * dpi))
  let n = 0
  let all = 0
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue
      all++
      n += at(bm, Math.round(x) + dx, Math.round(y) + dy)
    }
  }
  return n / all > 0.8
}

class Union {
  private p: number[]
  constructor(n: number) {
    this.p = Array.from({ length: n }, (_, i) => i)
  }
  find(i: number): number {
    while (this.p[i] !== i) {
      this.p[i] = this.p[this.p[i]]
      i = this.p[i]
    }
    return i
  }
  join(a: number, b: number) {
    this.p[this.find(a)] = this.find(b)
  }
}

// --- rectangles ----------------------------------------------------------------

interface Rect {
  box: Box
  edges: Seg[]
}

/** Closed rectangles drawn from four conductors' worth of line: a transfer
 *  switch's enclosure, a wireway, a border. Their edges are not conductors. */
function findRects(segs: Seg[], dpi: number): Rect[] {
  const tol = Math.max(3, Math.round(0.025 * dpi))
  const hs = segs.filter((s) => s.o === 'h')
  const vs = segs.filter((s) => s.o === 'v')
  const out: Rect[] = []
  for (let i = 0; i < hs.length; i++) {
    for (let j = 0; j < hs.length; j++) {
      const top = hs[i]
      const bot = hs[j]
      if (bot.c <= top.c + tol) continue
      if (Math.abs(top.a - bot.a) > tol || Math.abs(top.b - bot.b) > tol) continue
      const side = (x: number) =>
        vs.find((v) => Math.abs(v.c - x) <= tol && Math.abs(v.a - top.c) <= tol && Math.abs(v.b - bot.c) <= tol)
      const left = side(top.a)
      const right = side(top.b)
      if (!left || !right) continue
      out.push({ box: { x0: left.c, y0: top.c, x1: right.c, y1: bot.c }, edges: [top, bot, left, right] })
    }
  }
  return out
}

const inside = (b: Box, x: number, y: number, pad: number): boolean =>
  x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad

// --- the reading ---------------------------------------------------------------

interface End {
  seg: number
  end: 0 | 1
  x: number
  y: number
  dir: DraftTerminal['dir']
  /** Meets another conductor here. */
  attached: boolean
  /** Index into the rectangles, when it stops in or on one. */
  rect: number
  paired: boolean
}

/** Measurements of the ink in a window, with the conductors blanked out. */
interface Blob {
  n: number
  box: Box | null
}

function blobIn(bm: Bitmap, win: Box): Blob {
  const x0 = Math.max(0, Math.floor(win.x0))
  const x1 = Math.min(bm.w - 1, Math.ceil(win.x1))
  const y0 = Math.max(0, Math.floor(win.y0))
  const y1 = Math.min(bm.h - 1, Math.ceil(win.y1))
  let n = 0
  let bx0 = Infinity
  let by0 = Infinity
  let bx1 = -Infinity
  let by1 = -Infinity
  for (let y = y0; y <= y1; y++) {
    const row = y * bm.w
    for (let x = x0; x <= x1; x++) {
      if (!bm.ink[row + x]) continue
      n++
      if (x < bx0) bx0 = x
      if (x > bx1) bx1 = x
      if (y < by0) by0 = y
      if (y > by1) by1 = y
    }
  }
  return { n, box: n ? { x0: bx0, y0: by0, x1: bx1, y1: by1 } : null }
}

/** How the ink across a conductor behaves at its end. An arrowhead tapers:
 *  from the tip back the stroke widens steadily to a few line-widths, then
 *  drops to the line. A ground is far wider, and only at the very tip. A
 *  keynote loop or a tee a little way back is neither. */
function endShape(bm: Bitmap, e: End, s: Seg, dpi: number, lineT: number): EndShape {
  const reach = Math.round(0.25 * dpi)
  const half = Math.round(0.1 * dpi)
  const cap = 0.11 * dpi
  const sign = e.dir === 'down' || e.dir === 'right' ? 1 : -1
  const tipAt = (s.o === 'v' ? e.y : e.x) + sign * Math.round(0.04 * dpi)
  /** Width of the stroke through the centre line, `k` rows back from the tip. */
  const width = (k: number): number => {
    const along = tipAt - sign * k
    const px = (d: number) => (s.o === 'v' ? at(bm, Math.round(s.c) + d, along) : at(bm, along, Math.round(s.c) + d))
    if (!px(0)) return px(-1) || px(1) ? 1 : 0
    let lo = 0
    let hi = 0
    while (lo < half && px(-lo - 1)) lo++
    while (hi < half && px(hi + 1)) hi++
    return lo + hi + 1
  }
  const w: number[] = []
  for (let k = 0; k <= reach; k++) w.push(width(k))
  const first = w.findIndex((v) => v > 0)
  if (first < 0) return 'plain'
  const tip = w.slice(first, first + Math.round(0.07 * dpi))
  if (Math.max(...tip) >= 0.14 * dpi) return 'ground'
  let m = -1
  for (let k = first; k < w.length; k++) if (w[k] <= cap && (m < 0 || w[k] > w[m])) m = k
  const len = m - first
  if (m < 0 || w[m] < Math.max(lineT * 2, 0.035 * dpi) || len < 0.05 * dpi) return 'plain'
  const q = (f: number) => w[first + Math.round(len * f)]
  // A scan's edges wobble by a pixel; the widening must still be plain.
  return q(0.25) <= q(0.5) + 1 && q(0.5) <= q(0.75) + 1 && q(0.75) <= w[m] && q(0.75) >= q(0.25) + 2 ? 'arrow' : 'plain'
}

type EndShape = 'arrow' | 'ground' | 'plain'

export function detect(bm: Bitmap, opts: DetectOptions): Draft {
  const dpi = opts.dpi
  const tol = Math.max(3, Math.round(0.022 * dpi))
  const all = findSegments(bm, dpi)

  // Rectangles first: their edges would otherwise short every conductor
  // that enters one to every other.
  const rects = findRects(all, dpi)
  const rectEdge = new Set<Seg>(rects.flatMap((r) => r.edges))
  const segs = all.filter((s) => !rectEdge.has(s))

  // --- nets: conductors that touch ---
  const uf = new Union(segs.length)
  const hs = segs.map((s, i) => ({ s, i })).filter((e) => e.s.o === 'h')
  const vs = segs.map((s, i) => ({ s, i })).filter((e) => e.s.o === 'v')
  /** Perpendicular conductors meeting each one, with where along it. */
  const touching: { other: number; along: number }[][] = segs.map(() => [])
  for (const { s: h, i: hi } of hs) {
    for (const { s: v, i: vi } of vs) {
      if (!meets(h, v, tol)) continue
      if (crosses(h, v, tol * 3) && !dotAt(bm, v.c, h.c, dpi)) continue
      uf.join(hi, vi)
      touching[hi].push({ other: vi, along: v.c })
      touching[vi].push({ other: hi, along: h.c })
    }
  }

  // --- ends: attached, in a rectangle, or loose ---
  const ends: End[] = []
  segs.forEach((s, i) => {
    for (const end of [0, 1] as const) {
      const { x, y } = endPoint(s, end)
      const along = end === 0 ? s.a : s.b
      const attached = touching[i].some((t) => Math.abs(t.along - along) <= tol * 2)
      const rect = rects.findIndex((r) => inside(r.box, x, y, tol))
      const dir: End['dir'] = s.o === 'v' ? (end === 0 ? 'up' : 'down') : end === 0 ? 'left' : 'right'
      ends.push({ seg: i, end, x, y, dir, attached, rect, paired: false })
    }
  })
  // --- circles are machines; the arcs of one are not conductors ---
  const machines: { e: End; ring: Box }[] = []
  for (const e of ends) {
    if (e.rect >= 0) continue
    const ring = circleAt(bm, e, dpi)
    if (!ring || machines.some((m) => overlap(m.ring, ring))) continue
    machines.push({ e, ring })
  }
  const inMachine = (i: number): boolean => {
    const s = segs[i]
    const p = endPoint(s, 0)
    const q = endPoint(s, 1)
    return machines.some((m) => m.e.seg !== i && inside(m.ring, p.x, p.y, tol * 2) && inside(m.ring, q.x, q.y, tol * 2))
  }
  const scrap = new Set<number>()
  segs.forEach((_, i) => inMachine(i) && scrap.add(i))
  for (const m of machines) {
    m.e.attached = false
    m.e.paired = true
  }
  const loose = ends.filter((e) => !e.attached && e.rect < 0 && !scrap.has(e.seg))

  // --- arrowheads end a feeder; they are never one side of a device ---
  const lineT = median(segs.map((s) => s.t)) || 3
  const shape = new Map<End, EndShape>()
  for (const e of loose) shape.set(e, e.paired ? 'plain' : endShape(bm, e, segs[e.seg], dpi, lineT))
  const isArrow = (e: End) => shape.get(e) === 'arrow' && (e.dir === 'down' || e.dir === 'right')

  // --- devices: a symbol in the gap between a loose end and what it faces ---
  // What it faces is another loose end on the same line, or a conductor
  // lying square across its path (a breaker drawn hard under a bus, with no
  // lead long enough to count as a line of its own).
  const maxGap = Math.round(1.7 * dpi)
  const nearGap = Math.round(0.55 * dpi)
  const devices: DraftDevice[] = []
  interface Cand {
    a: End
    /** The far side: a loose end, or a conductor across the path. */
    b: End | null
    seg: number
    gap: number
    box: Box
    vertical: boolean
  }
  const candidates: Cand[] = []
  const half = Math.round(0.32 * dpi)
  const gapBox = (a: End, gap: number): Box => {
    switch (a.dir) {
      case 'down':
        return { x0: a.x - half, y0: a.y, x1: a.x + half, y1: a.y + gap }
      case 'up':
        return { x0: a.x - half, y0: a.y - gap, x1: a.x + half, y1: a.y }
      case 'right':
        return { x0: a.x, y0: a.y - half, x1: a.x + gap, y1: a.y + half }
      default:
        return { x0: a.x - gap, y0: a.y - half, x1: a.x, y1: a.y + half }
    }
  }
  for (const a of loose) {
    if (a.paired || isArrow(a) || shape.get(a) === 'ground') continue
    const vertical = a.dir === 'down' || a.dir === 'up'
    const sign = a.dir === 'down' || a.dir === 'right' ? 1 : -1
    const pos = vertical ? a.y : a.x
    const axis = vertical ? a.x : a.y
    if (sign > 0) {
      for (const b of loose) {
        if (b.paired || b === a) continue
        const facing = (a.dir === 'down' && b.dir === 'up') || (a.dir === 'right' && b.dir === 'left')
        if (!facing) continue
        const across = vertical ? Math.abs(a.x - b.x) : Math.abs(a.y - b.y)
        const gap = vertical ? b.y - a.y : b.x - a.x
        if (across > tol * 1.5 || gap <= 0 || gap > maxGap) continue
        // Two buses end to end are two buses, whatever is drawn between.
        if (touching[a.seg].length >= 2 && touching[b.seg].length >= 2) continue
        candidates.push({ a, b, seg: b.seg, gap, box: gapBox(a, gap), vertical })
      }
    }
    segs.forEach((s, i) => {
      if (scrap.has(i) || s.o === (vertical ? 'v' : 'h')) return
      const gap = (s.c - pos) * sign
      if (gap < tol * 2 || gap > nearGap) return
      if (axis < s.a - tol || axis > s.b + tol) return
      candidates.push({ a, b: null, seg: i, gap, box: gapBox(a, gap), vertical })
    })
  }
  candidates.sort((p, q) => p.gap - q.gap)
  // First the hops: a conductor passing through the gap between two ends
  // means the line jumped over it (a crossing drawn with break marks), and
  // the two halves are one conductor.
  for (const { a, b, gap, vertical } of candidates) {
    if (!b || a.paired || b.paired || gap >= 0.6 * dpi) continue
    const through = segs.some((s, i) => {
      if (i === a.seg || i === b.seg || scrap.has(i) || s.o === (vertical ? 'v' : 'h')) return false
      return vertical
        ? s.c > a.y && s.c < b.y && s.a < a.x - tol && s.b > a.x + tol
        : s.c > a.x && s.c < b.x && s.a < a.y - tol && s.b > a.y + tol
    })
    if (!through) continue
    uf.join(a.seg, b.seg)
    a.paired = true
    b.paired = true
  }
  const made: { d: DraftDevice; a: End; b: End | null }[] = []
  /** Gaps that were a keynote's loop, not a device: where to look for it. */
  const gapTags: { x: number; y0: number; y1: number; seg: number }[] = []
  for (const { a, b, seg, gap, box, vertical } of candidates) {
    if (a.paired || b?.paired) continue
    // A keynote's loop is drawn round the conductor and often breaks it:
    // a short gap with a tag's leader coming out of it is the conductor
    // carrying on, with a note on it.
    if (vertical && gap <= 0.45 * dpi) {
      let noted = false
      for (let y = Math.round(box.y0); y <= Math.round(box.y1) && !noted; y++) noted = hexagonBeside(bm, a.x, y, lineT, dpi) != null
      if (noted) {
        uf.join(a.seg, seg)
        a.paired = true
        if (b) b.paired = true
        gapTags.push({ x: a.x, y0: Math.round(box.y0), y1: Math.round(box.y1), seg: a.seg })
        continue
      }
    }
    const forward = a.dir === 'down' || a.dir === 'right'
    const read = classifyGap(bm, box, vertical, gap, dpi, b ? 'none' : forward ? 'high' : 'low')
    // Nothing drawn in it: two lines that happen to be in line, not a device.
    if (!read) continue
    a.paired = true
    if (b) b.paired = true
    const d: DraftDevice = { id: '', ...read, o: vertical ? 'v' : 'h', box, nets: forward ? [a.seg, seg] : [seg, a.seg] }
    made.push({ d, a, b })
  }
  // The body of a fuse or a switch has short straight strokes of its own,
  // and a "device" that starts on one of those, inside another device's
  // symbol, is part of that symbol.
  for (const m of made) {
    // Judged by the middle of the stroke it starts from: its end is on the
    // other symbol's edge, where it is neither in nor out.
    const from = segs[m.a.seg]
    const mid = from.o === 'v' ? { x: from.c, y: (from.a + from.b) / 2 } : { x: (from.a + from.b) / 2, y: from.c }
    const within = made.some((o) => o !== m && inside(o.d.box, mid.x, mid.y, 0) && area(o.d.box) > area(m.d.box))
    if (within) {
      m.a.paired = false
      if (m.b) m.b.paired = false
      scrap.add(m.a.seg)
    } else devices.push(m.d)
  }

  // --- nets, now that hops have joined theirs ---
  const netOf = new Map<number, number>()
  const nets: DraftNet[] = []
  const netId = (seg: number): number => {
    const root = uf.find(seg)
    let id = netOf.get(root)
    if (id == null) {
      id = nets.length
      netOf.set(root, id)
      nets.push({ id, segs: [], bus: null })
    }
    return id
  }
  segs.forEach((s, i) => {
    if (!scrap.has(i)) nets[netId(i)].segs.push(s)
  })
  for (const d of devices) d.nets = [netId(d.nets[0]), netId(d.nets[1])]

  // A bus is the conductor others tee into: something meets it away from
  // its ends. The longest such horizontal in a net is the bar.
  segs.forEach((s, i) => {
    if (s.o !== 'h' || scrap.has(i)) return
    const tees = touching[i].filter((t) => t.along > s.a + tol * 2 && t.along < s.b - tol * 2).length
    const taps = devices.filter((d) => d.o === 'v' && (d.nets[0] === netId(i) || d.nets[1] === netId(i))).length
    if (s.b - s.a < 0.6 * dpi || (!tees && touching[i].length + taps < 3)) return
    const net = nets[netId(i)]
    if (!net.bus || s.b - s.a > net.bus.b - net.bus.a) net.bus = s
  })

  // --- rectangles with conductors into them ---
  const switches: DraftSwitchBox[] = []
  rects.forEach((r, ri) => {
    const ports: DraftSwitchBox['ports'] = []
    for (const e of ends) {
      if (e.rect !== ri || e.attached || scrap.has(e.seg)) continue
      const s = segs[e.seg]
      // The side it comes in by is the one its other end is beyond.
      const far = endPoint(s, e.end === 0 ? 1 : 0)
      if (inside(r.box, far.x, far.y, -tol)) continue // wholly inside: part of the symbol
      let side: DraftSwitchBox['ports'][number]['side']
      if (s.o === 'v') side = far.y < r.box.y0 ? 'top' : 'bottom'
      else side = far.x < r.box.x0 ? 'left' : 'right'
      ports.push({ side, net: netId(e.seg), x: e.x, y: e.y })
    }
    // Three ways in is a transfer switch; a box with a bus drawn through it
    // (a wireway, an enclosure) is just a box.
    if (ports.length === 3) switches.push({ id: '', box: r.box, ports })
  })

  // --- what is left stops in mid-air ---
  const terminals: DraftTerminal[] = []
  for (const m of machines) {
    const e = m.e
    terminals.push({ id: '', kind: 'generator', confidence: 0.7, x: e.x, y: e.y, dir: e.dir, net: netId(e.seg), box: m.ring })
  }
  const inSymbol = (e: End) => devices.some((d) => inside(d.box, e.x, e.y, 0))
  for (const e of loose) {
    if (e.paired || inSymbol(e)) continue
    const kind = shape.get(e)
    // An arrowhead says so outright. A conductor that runs down a good way
    // and simply stops is taken for a feeder too, less surely: a faint or
    // oddly drawn arrowhead is commoner than a line to nowhere.
    const s = segs[e.seg]
    const stops = kind === 'plain' && e.dir === 'down' && s.b - s.a >= 0.3 * dpi && touching[e.seg].length < 2
    if (kind !== 'arrow' && !stops) continue
    const here: Box = { x0: e.x - 2, y0: e.y - 2, x1: e.x + 2, y1: e.y + 2 }
    terminals.push({
      id: '',
      kind: 'feeder',
      confidence: kind === 'arrow' ? 0.85 : 0.5,
      x: e.x,
      y: e.y,
      dir: e.dir,
      net: netId(e.seg),
      box: here,
    })
  }

  // --- keep the drawing, drop the lettering ---
  // Underlines, table rules and the strokes of large titles all read as
  // conductors. They join nothing, so they fall out as small islands: what
  // is kept is every island with a bus and a device on it.
  const island = new Union(nets.length)
  for (const d of devices) island.join(d.nets[0], d.nets[1])
  for (const sw of switches) for (const p of sw.ports) island.join(sw.ports[0].net, p.net)
  const weight = new Map<number, { buses: number; parts: number; devices: number; arrows: number }>()
  const tally = (net: number, key: 'buses' | 'parts' | 'devices' | 'arrows') => {
    const root = island.find(net)
    const w = weight.get(root) ?? { buses: 0, parts: 0, devices: 0, arrows: 0 }
    w[key]++
    weight.set(root, w)
  }
  for (const n of nets) if (n.bus) tally(n.id, 'buses')
  for (const d of devices) {
    tally(d.nets[0], 'parts')
    tally(d.nets[0], 'devices')
  }
  for (const t of terminals) {
    tally(t.net, 'parts')
    if (t.kind === 'feeder' && t.confidence > 0.8) tally(t.net, 'arrows')
  }
  // And of those, the one-line itself: a detail or a second diagram on the
  // same sheet is its own island, a fraction of the size. One exception: a
  // device with an arrowhead below it and no bus is a feeder whose lead to
  // its bus the scan lost. It is kept, unconnected, to be put right.
  const most = Math.max(0, ...[...weight.values()].filter((w) => w.buses >= 1).map((w) => w.parts))
  const kept = (net: number): boolean => {
    const w = weight.get(island.find(net))
    if (!w) return false
    if (w.buses >= 1) return w.parts >= 2 && w.parts >= most * 0.25
    return most > 0 && w.devices >= 1 && w.arrows >= 1 && w.parts <= 4
  }
  const keptDevices = devices.filter((d) => kept(d.nets[0]))
  const keptTerminals = terminals.filter((t) => kept(t.net))
  const keptSwitches = switches.filter((sw) => kept(sw.ports[0].net))

  // The supply: of the conductors that run up and stop, the highest.
  const supply = loose
    .filter((e) => e.dir === 'up' && !e.paired && !inSymbol(e) && kept(netId(e.seg)) && shape.get(e) !== 'ground')
    .sort((p, q) => p.y - q.y)[0]
  if (supply && nets[netId(supply.seg)].segs.length <= 2) {
    const here: Box = { x0: supply.x - 2, y0: supply.y - 2, x1: supply.x + 2, y1: supply.y + 2 }
    keptTerminals.push({ id: '', kind: 'source', confidence: 0.5, x: supply.x, y: supply.y, dir: 'up', net: netId(supply.seg), box: here })
  }

  // --- keynotes: a hexagon on a leader off the side of a conductor ---
  const tags: DraftTag[] = []
  const tagged = (x: number, y: number, t: number, net: number) => {
    const hex = hexagonBeside(bm, x, y, t, dpi)
    if (!hex || tags.some((o) => overlap(o.box, hex))) return
    tags.push({ id: '', x, y, net, box: hex })
  }
  segs.forEach((s, i) => {
    if (s.o !== 'v' || scrap.has(i) || !kept(netId(i))) return
    for (let y = Math.round(s.a); y <= Math.round(s.b); y++) tagged(s.c, y, s.t, netId(i))
  })
  // And the ones whose loop broke the conductor they are on.
  for (const g of gapTags) if (kept(netId(g.seg))) for (let y = g.y0; y <= g.y1; y++) tagged(g.x, y, lineT, netId(g.seg))
  tags.sort((p, q) => p.y - q.y || p.x - q.x).forEach((t, i) => (t.id = `k${i + 1}`))

  // In reading order, so ids are stable from run to run.
  const order = (p: Box, q: Box) => p.y0 - q.y0 || p.x0 - q.x0
  keptDevices.sort((p, q) => order(p.box, q.box)).forEach((d, i) => (d.id = `d${i + 1}`))
  keptTerminals.sort((p, q) => p.y - q.y || p.x - q.x).forEach((t, i) => (t.id = `t${i + 1}`))
  keptSwitches.sort((p, q) => order(p.box, q.box)).forEach((sw, i) => (sw.id = `s${i + 1}`))

  return {
    dpi,
    w: bm.w,
    h: bm.h,
    nets: nets.filter((n) => kept(n.id)),
    devices: keptDevices,
    terminals: keptTerminals,
    switches: keptSwitches,
    tags,
    segs: all,
  }
}

/** A keynote hexagon on a leader straight out from a vertical conductor at
 *  (x, y): ink running sideways from the line, ending in a closed outline
 *  about a quarter inch across. */
function hexagonBeside(bm: Bitmap, x: number, y: number, t: number, dpi: number): Box | null {
  const hexMin = 0.13 * dpi
  const hexMax = 0.34 * dpi
  const cxw = Math.round(x)
  const edge = Math.ceil(t / 2) + 1
  for (const dir of [-1, 1] as const) {
    let run = 0
    // The leader may start a pixel or two off a line the loop has broken.
    let from = edge
    while (from < edge + 4 && !at(bm, cxw + dir * from, y)) from++
    while (run < 0.7 * dpi && at(bm, cxw + dir * (from + run), y)) run++
    if (run < 0.06 * dpi) continue
    const tipX = cxw + dir * (from + run)
    const win: Box = {
      x0: dir > 0 ? tipX - 4 : tipX - hexMax - 4,
      x1: dir > 0 ? tipX + hexMax + 4 : tipX + 4,
      y0: y - hexMax * 0.7,
      y1: y + hexMax * 0.7,
    }
    const b = joinedTo(bm, win, win, tipX - dir, y, 2).box
    if (!b) continue
    // The leader is part of what was found; the hexagon is the tall part.
    const hex = tallPart(bm, b, hexMin)
    if (!hex) continue
    const w = hex.x1 - hex.x0
    const h = hex.y1 - hex.y0
    if (w < hexMin || w > hexMax || h < hexMin || h > hexMax || w / h < 0.7 || w / h > 1.45) continue
    if (enclosed(bm, hex)) return hex
  }
  return null
}

/** The part of a blob whose columns are at least `minH` tall: a hexagon
 *  without the leader that runs into it. */
function tallPart(bm: Bitmap, b: Box, minH: number): Box | null {
  let x0 = -1
  let x1 = -1
  let y0 = Infinity
  let y1 = -Infinity
  for (let x = Math.round(b.x0); x <= Math.round(b.x1); x++) {
    let top = -1
    let bottom = -1
    for (let y = Math.round(b.y0); y <= Math.round(b.y1); y++) {
      if (!at(bm, x, y)) continue
      if (top < 0) top = y
      bottom = y
    }
    if (top < 0 || bottom - top < minH * 0.45) continue
    if (x0 < 0) x0 = x
    x1 = x
    y0 = Math.min(y0, top)
    y1 = Math.max(y1, bottom)
  }
  return x0 < 0 ? null : { x0, y0, x1, y1 }
}

/** Whether a box holds a closed outline: from its middle, ink is met in
 *  every direction before the edge. */
function enclosed(bm: Bitmap, b: Box): boolean {
  const cx = (b.x0 + b.x1) / 2
  const cy = (b.y0 + b.y1) / 2
  const rx = (b.x1 - b.x0) / 2 + 2
  const ry = (b.y1 - b.y0) / 2 + 2
  let hit = 0
  const rays = 12
  for (let k = 0; k < rays; k++) {
    const th = (k / rays) * Math.PI * 2
    // From a little out from the centre, where the number is.
    for (let f = 0.55; f <= 1; f += 0.03) {
      if (at(bm, Math.round(cx + Math.cos(th) * rx * f), Math.round(cy + Math.sin(th) * ry * f))) {
        hit++
        break
      }
    }
  }
  return hit >= rays - 1
}

const area = (b: Box): number => (b.x1 - b.x0) * (b.y1 - b.y0)
const overlap = (p: Box, q: Box): boolean => p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1

function median(v: number[]): number {
  if (!v.length) return 0
  const s = [...v].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/** The ink joined to a point, within a window: a symbol drawn on the end
 *  of a conductor, without the lettering that happens to sit beside it. */
interface Joined {
  n: number
  box: Box | null
  seen: Set<number>
}

function joinedTo(
  bm: Bitmap,
  win: Box,
  /** Only ink in here is measured; the search may run a little outside. */
  count: Box,
  x: number,
  y: number,
  hop: number,
  into?: Set<number>,
): Joined {
  const x0 = Math.max(0, Math.floor(win.x0))
  const x1 = Math.min(bm.w - 1, Math.ceil(win.x1))
  const y0 = Math.max(0, Math.floor(win.y0))
  const y1 = Math.min(bm.h - 1, Math.ceil(win.y1))
  const seen = into ?? new Set<number>()
  const stack: number[] = []
  // The end of a line is a few pixels across: seed from all of them. And a
  // symbol is seldom drawn (or scanned) quite touching the line it is on,
  // nor an arc in one unbroken stroke, so ink a hair apart counts as joined.
  for (let dy = -hop; dy <= hop; dy++) {
    for (let dx = -hop; dx <= hop; dx++) {
      const px = Math.round(x) + dx
      const py = Math.round(y) + dy
      if (px < x0 || px > x1 || py < y0 || py > y1) continue
      const i = py * bm.w + px
      if (bm.ink[i] && !seen.has(i)) {
        seen.add(i)
        stack.push(i)
      }
    }
  }
  let n = 0
  let bx0 = Infinity
  let by0 = Infinity
  let bx1 = -Infinity
  let by1 = -Infinity
  while (stack.length) {
    const i = stack.pop()!
    const px = i % bm.w
    const py = (i - px) / bm.w
    if (px >= count.x0 && px <= count.x1 && py >= count.y0 && py <= count.y1) {
      n++
      if (px < bx0) bx0 = px
      if (px > bx1) bx1 = px
      if (py < by0) by0 = py
      if (py > by1) by1 = py
    }
    for (let dy = -hop; dy <= hop; dy++) {
      for (let dx = -hop; dx <= hop; dx++) {
        const qx = px + dx
        const qy = py + dy
        if (qx < x0 || qx > x1 || qy < y0 || qy > y1) continue
        const j = qy * bm.w + qx
        if (bm.ink[j] && !seen.has(j)) {
          seen.add(j)
          stack.push(j)
        }
      }
    }
  }
  return { n, box: n ? { x0: bx0, y0: by0, x1: bx1, y1: by1 } : null, seen }
}

/** What is drawn in a gap; null when nothing is. Read from the ink joined
 *  to each conductor end, so a rating written beside the symbol does not
 *  count. A breaker is one arc that joins both ends, bulging to a side. A
 *  transformer has a winding on each end, broad and even about the line. A
 *  fused switch has a blade and a narrow fuse body that do not meet. */
function classifyGap(
  bm: Bitmap,
  box: Box,
  vertical: boolean,
  gap: number,
  dpi: number,
  /** Where a conductor lies across the gap instead of ending at it: on
   *  the up/left side, the down/right side, or neither (two ends). */
  across: 'low' | 'high' | 'none',
): { kind: DeviceKind; confidence: number } | null {
  const twoEnds = across === 'none'
  const inches = gap / dpi
  const cx = (box.x0 + box.x1) / 2
  const cy = (box.y0 + box.y1) / 2
  const lowEnd = vertical ? { x: cx, y: box.y0 } : { x: box.x0, y: cy }
  const highEnd = vertical ? { x: cx, y: box.y1 } : { x: box.x1, y: cy }
  // Read from the conductor's end; stop short of one lying across. A
  // symbol's end caps sit a shade beyond the end of the line they are on,
  // so the search runs that far past each end; what is measured does not.
  const hop = Math.max(2, Math.round(0.035 * dpi))
  const inner: Box = vertical
    ? { ...box, y0: box.y0 + 1, y1: box.y1 - 1 }
    : { ...box, x0: box.x0 + 1, x1: box.x1 - 1 }
  const win: Box = { ...box }
  const past = hop * 2
  if (vertical) {
    win.y0 = across === 'low' ? box.y0 + 3 : box.y0 - past
    win.y1 = across === 'high' ? box.y1 - 3 : box.y1 + past
  } else {
    win.x0 = across === 'low' ? box.x0 + 3 : box.x0 - past
    win.x1 = across === 'high' ? box.x1 - 3 : box.x1 + past
  }
  const start = across === 'low' ? highEnd : lowEnd
  const stop = across === 'low' ? lowEnd : highEnd
  const head = joinedTo(bm, win, inner, start.x, start.y, hop)
  const hb = head.box
  const joined =
    !!hb &&
    (across === 'low'
      ? (vertical ? hb.y0 : hb.x0) <= (vertical ? inner.y0 : inner.x0) + hop
      : (vertical ? hb.y1 : hb.x1) >= (vertical ? inner.y1 : inner.x1) - hop)
  const foot = twoEnds && !joined ? joinedTo(bm, win, inner, stop.x, stop.y, hop, new Set(head.seen)) : null
  if (head.n + (foot?.n ?? 0) < Math.max(12, 0.12 * dpi)) return null

  const centre = vertical ? cx : cy
  const reach = (j: Joined | null) => {
    if (!j?.box) return { lo: 0, hi: 0 }
    return {
      lo: Math.max(0, centre - (vertical ? j.box.x0 : j.box.y0)),
      hi: Math.max(0, (vertical ? j.box.x1 : j.box.y1) - centre),
    }
  }
  const broad = (r: { lo: number; hi: number }) =>
    r.lo + r.hi >= 0.26 * dpi && Math.abs(r.hi - r.lo) / (r.hi + r.lo) < 0.3
  const h = reach(head)
  const f = reach(foot)
  if (joined) {
    if (broad(h)) return { kind: 'transformer', confidence: 0.55 }
    if (inches <= 0.6) return { kind: 'breaker', confidence: 0.85 }
    return { kind: 'unknown', confidence: 0.3 }
  }
  if (broad(h) && broad(f)) return { kind: 'transformer', confidence: 0.85 }
  if (inches > 0.45) return { kind: 'fuse', confidence: 0.6 }
  return { kind: twoEnds ? 'switch' : 'breaker', confidence: 0.5 }
}

/** A machine: a circle the conductor runs up to. Tested by walking rays out
 *  from a centre one radius beyond the end and finding ink at the same
 *  distance on nearly all of them. */
function circleAt(bm: Bitmap, e: End, dpi: number): Box | null {
  const dx = e.dir === 'right' ? 1 : e.dir === 'left' ? -1 : 0
  const dy = e.dir === 'down' ? 1 : e.dir === 'up' ? -1 : 0
  for (let r = Math.round(0.22 * dpi); r <= Math.round(0.75 * dpi); r += Math.max(2, Math.round(0.02 * dpi))) {
    const cx = e.x + dx * r
    const cy = e.y + dy * r
    let hit = 0
    const rays = 24
    const slack = Math.max(3, Math.round(0.035 * dpi))
    for (let k = 0; k < rays; k++) {
      const th = (k / rays) * Math.PI * 2
      let found = false
      for (let d = r - slack; d <= r + slack && !found; d++) {
        if (at(bm, Math.round(cx + Math.cos(th) * d), Math.round(cy + Math.sin(th) * d))) found = true
      }
      if (found) hit++
    }
    // And hollow: a filled blob is not a machine.
    const fill = inkIn(bm, { x0: cx - r / 2, y0: cy - r / 2, x1: cx + r / 2, y1: cy + r / 2 }) / (r * r)
    if (hit >= rays - 3 && fill < 0.25) return { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r }
  }
  return null
}
