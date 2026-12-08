// From what was detected and what was read to a list a person can check.
//
// Detection gives shapes (a bus, a gap with a winding either end, an arrow);
// OCR gives lines of text with a place on the sheet. This file joins the two
// by where things are: the name written over a bus, the rating written in a
// transformer's gap, the panel name running down from an arrowhead. The
// result is one row per element, every field of it editable in the wizard,
// because both halves of the reading are guesses.

import type { Box, Draft, DraftDevice, DraftTerminal } from './detect'

/** A line of text found on the sheet, in the bitmap's upright pixels. */
export interface TextLine {
  text: string
  /** 0..100, as the OCR engine reports it. */
  conf: number
  box: Box
  /** Written running up the sheet (read by turning it a quarter turn). */
  vertical: boolean
  /** The keynote tag this is the number in, when it was read out of one. */
  tag?: string
}

export type ItemKind =
  | 'bus'
  | 'breaker'
  | 'transformer'
  | 'fuse'
  | 'switch'
  | 'transfer'
  | 'feeder'
  | 'generator'
  | 'source'
  | 'conductor'
  | 'unknown'

export const KIND_LABELS: Record<ItemKind, string> = {
  bus: 'Bus / panel',
  breaker: 'Breaker',
  transformer: 'Transformer',
  fuse: 'Fused switch',
  switch: 'Switch',
  transfer: 'Transfer switch',
  feeder: 'Feeder to a panel',
  generator: 'Generator',
  source: 'Utility source',
  conductor: 'Conductor keynote',
  unknown: 'Unrecognised',
}

/** The kinds a row can be changed to, by what was found there. */
export const KIND_CHOICES: Record<'bus' | 'device' | 'terminal' | 'transfer' | 'tag', ItemKind[]> = {
  bus: ['bus'],
  device: ['breaker', 'fuse', 'switch', 'transformer'],
  terminal: ['feeder', 'generator', 'source'],
  transfer: ['transfer'],
  tag: ['conductor'],
}

export interface ReviewItem {
  /** The draft element's id, prefixed by what it is: `n3` a net's bus, `d7`
   *  a device, `t2` a terminal, `s1` a transfer switch. */
  id: string
  family: keyof typeof KIND_CHOICES
  kind: ItemKind
  name: string
  /** 0..1 for the shape; text adds nothing to it. */
  confidence: number
  /** Where it is on the scan. */
  box: Box
  /** Left out of the circuit when false. */
  include: boolean
  /** Ratings, when the kind has them. */
  kv?: number
  kv2?: number
  kva?: number
  amps?: number
  kw?: number
  /** A conductor keynote's note: "(4) #4/0, (1) #4 GROUND IN 2-1/2\" CONDUIT". */
  spec?: string
  /** The text the fields were read from, shown beside them. */
  read: string
}

const cx = (b: Box) => (b.x0 + b.x1) / 2
const cy = (b: Box) => (b.y0 + b.y1) / 2

/** Distance between two boxes' nearest edges; 0 when they overlap. */
function gapBetween(p: Box, q: Box): number {
  const dx = Math.max(0, p.x0 - q.x1, q.x0 - p.x1)
  const dy = Math.max(0, p.y0 - q.y1, q.y0 - p.y1)
  return Math.hypot(dx, dy)
}

/** OCR's habits with drafting lettering, undone where the context is plain:
 *  stray punctuation at the ends, and the look-alikes inside a number. */
export function tidy(text: string): string {
  return text
    .replace(/[|_~`'"‘’“”]+/g, ' ')
    .replace(/[—–]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-.,:;)(]+|[\s\-.,:;(]+$/g, '')
    .trim()
}

const looksLikeName = (t: string): boolean => /[A-Z]{2,}/.test(t) && t.length >= 3 && t.length <= 40

/** "225 kVA", "112½ kVA", "112.5KVA". */
export function readKva(text: string): number | undefined {
  const m = /(\d+(?:\.\d+)?)\s*(½|1\/2)?\s*k\s?va/i.exec(text)
  if (!m) return undefined
  return Number(m[1]) + (m[2] ? 0.5 : 0)
}

/** "480-208Y/120" gives [0.48, 0.208]; "480/277V" gives [0.48]. In kV. */
export function readVolts(text: string): number[] {
  const pair = /(\d{3,5})\s*[-–]\s*(\d{3,5})\s*Y?/i.exec(text)
  if (pair) return [Number(pair[1]) / 1000, Number(pair[2]) / 1000]
  const one = /(\d{3,5})\s*Y?\s*\/\s*\d{3}\s*V?/i.exec(text)
  if (one) return [Number(one[1]) / 1000]
  return []
}

/** "70A", "1600 A". */
export function readAmps(text: string): number | undefined {
  const m = /(\d{2,4})\s*A\b/.exec(text)
  return m ? Number(m[1]) : undefined
}

/** "150 kW". */
export function readKw(text: string): number | undefined {
  const m = /(\d+(?:\.\d+)?)\s*kw/i.exec(text)
  return m ? Number(m[1]) : undefined
}

function uniqueName(base: string, taken: Set<string>): string {
  let name = base
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}-${i}`
  taken.add(name.toLowerCase())
  return name
}

/** An OpenDSS element name: no spaces, dots or equals signs. */
export function dssName(text: string): string {
  return text.replace(/[\s.=]+/g, '-').replace(/[^A-Za-z0-9_\-/]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '')
}

export function reviewItems(draft: Draft, lines: TextLine[]): ReviewItem[] {
  const dpi = draft.dpi
  const notes = keynotes(lines)
  const text = lines
    .filter((l) => !l.tag)
    .map((l) => ({ ...l, text: tidy(l.text) }))
    .filter((l) => l.text.length > 0 && l.conf >= 25)
  const used = new Set<TextLine>()
  const taken = new Set<string>()
  const items: ReviewItem[] = []

  /** The best unused line for which `score` is lowest and finite. */
  const pick = (score: (l: TextLine) => number): TextLine | null => {
    let best: TextLine | null = null
    let bestScore = Infinity
    for (const l of text) {
      if (used.has(l)) continue
      const s = score(l)
      if (s < bestScore) {
        bestScore = s
        best = l
      }
    }
    if (best) used.add(best)
    return best
  }
  const near = (box: Box, reach: number, want: (l: TextLine) => boolean = () => true): TextLine[] =>
    text.filter((l) => !used.has(l) && want(l) && gapBetween(l.box, box) <= reach).sort((p, q) => p.box.y0 - q.box.y0 || p.box.x0 - q.box.x0)

  // --- buses: the name is written just above the bar, over its length ---
  const buses = draft.nets.filter((n) => n.bus).sort((p, q) => p.bus!.c - q.bus!.c || p.bus!.a - q.bus!.a)
  for (const net of buses) {
    const bus = net.bus!
    const box: Box = { x0: bus.a, y0: bus.c - bus.t, x1: bus.b, y1: bus.c + bus.t }
    const label = pick((l) => {
      if (l.vertical || !looksLikeName(l.text)) return Infinity
      const above = bus.c - l.box.y1
      if (above < -0.02 * dpi || above > 0.3 * dpi) return Infinity
      if (l.box.x1 < bus.a - 0.1 * dpi || l.box.x0 > bus.b + 0.1 * dpi) return Infinity
      return above
    })
    const raw = label?.text ?? ''
    items.push({
      id: `n${net.id}`,
      family: 'bus',
      kind: 'bus',
      name: uniqueName(dssName(raw) || `BUS-${items.length + 1}`, taken),
      confidence: label ? 0.9 : 0.6,
      box,
      include: true,
      read: raw,
    })
  }

  // --- transfer switches: name and rating written beside the enclosure ---
  for (const sw of draft.switches) {
    const found = near(sw.box, 0.6 * dpi, (l) => !l.vertical).slice(0, 3)
    found.forEach((l) => used.add(l))
    const raw = found.map((l) => l.text).join(' ')
    const named = found.find((l) => looksLikeName(l.text))
    items.push({
      id: sw.id,
      family: 'transfer',
      kind: 'transfer',
      name: uniqueName(dssName(named?.text ?? '') || `ATS-${items.length + 1}`, taken),
      confidence: 0.75,
      box: sw.box,
      include: true,
      amps: readAmps(raw),
      read: raw,
    })
  }

  // --- devices ---
  const device = (d: DraftDevice): ReviewItem => {
    const item: ReviewItem = {
      id: d.id,
      family: 'device',
      kind: d.kind === 'unknown' ? 'breaker' : d.kind,
      name: '',
      confidence: d.kind === 'unknown' ? 0.3 : d.confidence,
      box: d.box,
      include: true,
      read: '',
    }
    if (d.kind === 'transformer') {
      // Name and rating, then the voltages, written across the gap.
      const reach: Box = { x0: d.box.x0 - 0.8 * dpi, x1: d.box.x1 + 0.8 * dpi, y0: d.box.y0, y1: d.box.y1 }
      const found = near(reach, 0, (l) => !l.vertical && cy(l.box) > d.box.y0 && cy(l.box) < d.box.y1)
      found.forEach((l) => used.add(l))
      const raw = found.map((l) => l.text).join(' ')
      item.read = raw
      item.kva = readKva(raw)
      const volts = readVolts(raw)
      if (volts.length === 2) [item.kv, item.kv2] = volts
      const named = /\bT-[A-Z0-9]+/.exec(raw)
      item.name = named ? dssName(named[0]) : /power company|utility|service/i.test(raw) ? 'UTILITY-XFMR' : ''
      // "T-A 75 kVA" read with its space lost is "T-A75 kVA": a name that
      // ends in a letter, run straight into the rating.
      const glued = /\b(T-[A-Z0-9]*[A-Z])(\d+(?:\.\d+)?)\s*(½|1\/2)?\s*k\s?va/i.exec(raw)
      if (glued) {
        item.name = dssName(glued[1])
        item.kva = Number(glued[2]) + (glued[3] ? 0.5 : 0)
      }
    } else {
      // A fused switch's rating is beside it; a breaker's circuit number is
      // in the gap, on the side its arc is not.
      const found = near(d.box, 0.12 * dpi, (l) => !l.vertical && l.box.y1 > d.box.y0 - 0.1 * dpi && l.box.y0 < d.box.y1 + 0.1 * dpi)
        .filter((l) => l.text.length <= 12)
        .slice(0, 2)
      found.forEach((l) => used.add(l))
      const raw = found.map((l) => l.text).join(' ')
      item.read = raw
      item.amps = readAmps(raw)
    }
    return item
  }
  const deviceItems = draft.devices.map(device)

  // --- terminals ---
  const terminal = (t: DraftTerminal): ReviewItem => {
    const here: Box = t.box
    const item: ReviewItem = {
      id: t.id,
      family: 'terminal',
      kind: t.kind === 'open' || t.kind === 'ground' ? 'feeder' : t.kind,
      name: '',
      confidence: t.confidence,
      box: { x0: here.x0 - 0.1 * dpi, y0: here.y0 - 0.1 * dpi, x1: here.x1 + 0.1 * dpi, y1: here.y1 + 0.1 * dpi },
      include: true,
      read: '',
    }
    if (t.kind === 'feeder') {
      // The panel it feeds, lettered running down from the arrowhead.
      const label = pick((l) => {
        const along = t.dir === 'down' ? l.box.y0 - t.y : l.box.x0 - t.x
        const off = t.dir === 'down' ? Math.abs(cx(l.box) - t.x) : Math.abs(cy(l.box) - t.y)
        if (l.vertical !== (t.dir === 'down')) return Infinity
        if (along < -0.08 * dpi || along > 0.3 * dpi || off > 0.12 * dpi) return Infinity
        return along + off
      })
      item.read = label?.text ?? ''
      item.name = dssName(item.read)
    } else if (t.kind === 'generator') {
      const found = near(t.box, 0.5 * dpi, (l) => !l.vertical).slice(0, 3)
      found.forEach((l) => used.add(l))
      const raw = found.map((l) => l.text).join(' ')
      item.read = raw
      item.kw = readKw(raw)
      item.kv = readVolts(raw)[0]
      item.box = t.box
      item.name = /emergency/i.test(raw) ? 'EMERGENCY-GEN' : /stand-?by/i.test(raw) ? 'STANDBY-GEN' : 'GEN'
    } else if (t.kind === 'source') {
      item.name = 'UTILITY'
    }
    return item
  }
  const terminalItems = draft.terminals.filter((t) => t.kind !== 'open' && t.kind !== 'ground').map(terminal)

  // --- names for what the sheet did not name ---
  // The longest bus with no name is the service's main bus.
  const unnamed = items.filter((i) => i.family === 'bus' && !i.read)
  const main = [...unnamed].sort((p, q) => q.box.x1 - q.box.x0 - (p.box.x1 - p.box.x0))[0]
  if (main && main.box.x1 - main.box.x0 >= Math.max(...items.filter((i) => i.family === 'bus').map((i) => i.box.x1 - i.box.x0))) {
    taken.delete(main.name.toLowerCase())
    main.name = uniqueName('MSB', taken)
  }
  // A breaker is known by the bus it is on and its place along it, left to
  // right: the circuit number lettered beside it is too small to trust, and
  // stays in the row's "read" column for the person checking.
  const busName = new Map<number, string>()
  for (const it of items) if (it.family === 'bus') busName.set(Number(it.id.slice(1)), it.name.replace(/^PANEL-/i, ''))
  const byKind: Record<string, string> = { breaker: '', fuse: 'FSS', switch: 'SW' }
  const place = new Map<number, number>()
  const order = draft.devices.map((d, i) => ({ d, it: deviceItems[i], i })).sort((p, q) => p.d.box.x0 - q.d.box.x0)
  for (const { d, it, i } of order) {
    if (it.kind === 'transformer') {
      it.name = uniqueName(it.name || `T-${i + 1}`, taken)
      continue
    }
    const tag = byKind[it.kind] ?? ''
    const above = busName.get(d.nets[0])
    const below = busName.get(d.nets[1])
    let base: string
    if (above != null) {
      const k = (place.get(d.nets[0]) ?? 0) + 1
      place.set(d.nets[0], k)
      base = `${above}-${tag}${k}`
    } else if (below != null) base = `${below}-${tag || 'MAIN'}`
    else base = `${tag || 'CB'}-${i + 1}`
    it.name = uniqueName(dssName(base), taken)
  }
  for (const it of terminalItems) it.name = uniqueName(it.name || (it.kind === 'feeder' ? 'PANEL' : it.kind.toUpperCase()), taken)

  // --- keynotes: the number in the hexagon, and the note it stands for ---
  const tagItems: ReviewItem[] = draft.tags.map((t) => {
    const read = lines.find((l) => l.tag === t.id)
    const n = Number(/\d{1,2}/.exec(read?.text ?? '')?.[0])
    const spec = Number.isFinite(n) ? (notes.get(n) ?? '') : ''
    return {
      id: t.id,
      family: 'tag',
      kind: 'conductor',
      name: Number.isFinite(n) ? String(n) : '',
      confidence: spec ? 0.8 : 0.4,
      box: t.box,
      include: true,
      spec,
      read: Number.isFinite(n) ? `keynote ${n}` : '',
    }
  })

  return [...items, ...deviceItems, ...terminalItems, ...tagItems]
}

const CONDUCTOR_NOTE = /#|\bGROUND\b|\bCONDUIT\b|KCMIL|MCM/i

/** The sheet's numbered notes, by number.
 *
 *  The list is found by its conductor notes ("(4) #4, (1) #8 GROUND IN
 *  1-1/4" CONDUIT"), which are easy to tell, and taken as the column of
 *  lines that start where they do. The numbers down its left edge are small
 *  and often not read at all, so a note's number comes from its place: the
 *  lines are evenly spaced, and counting from any number that *was* read
 *  (or from 1 at the top, when none was) gives the rest. */
export function sheetNotes(lines: TextLine[]): Map<number, string> {
  const flat = lines.filter((l) => !l.vertical && !l.tag && l.conf >= 40)
  const clean = (t: string) => t.trim().replace(/^[.\s]+/, '').replace(/\$(?=\d)/g, '#').replace(/[”“]/g, '"')
  const body = (l: TextLine) => clean(l.text).replace(/^\d{1,2}\s*[.)]\s+/, '')
  const seeds = flat.filter((l) => /^\(\d+\)/.test(body(l)) && CONDUCTOR_NOTE.test(l.text))
  if (seeds.length < 2) {
    // One note, or none: only what carries its own number.
    const out = new Map<number, string>()
    for (const l of flat) {
      const m = /^(\d{1,2})\s*[.)]\s+(.{5,})$/.exec(clean(l.text))
      if (m && CONDUCTOR_NOTE.test(m[2])) out.set(Number(m[1]), m[2])
    }
    return out
  }
  const xs = seeds.map((l) => l.box.x0).sort((p, q) => p - q)
  const left = xs[Math.floor(xs.length / 2)]
  const height = seeds[0].box.y1 - seeds[0].box.y0
  const column = flat
    .filter((l) => Math.abs(l.box.x0 - left) <= height * 2.5 && body(l).length >= 5)
    .sort((p, q) => p.box.y0 - q.box.y0)
  // Keep the run of evenly spaced lines the seeds are in.
  const gaps = column.slice(1).map((l, i) => l.box.y0 - column[i].box.y0).sort((p, q) => p - q)
  const pitch = gaps[Math.floor(gaps.length / 2)] || height * 2
  const first = column.indexOf(seeds.sort((p, q) => p.box.y0 - q.box.y0)[0])
  const run = [column[first]]
  for (let i = first + 1; i < column.length && column[i].box.y0 - run[run.length - 1].box.y0 < pitch * 2.6; i++) run.push(column[i])
  for (let i = first - 1; i >= 0 && run[0].box.y0 - column[i].box.y0 < pitch * 2.6; i--) run.unshift(column[i])

  // A number read cleanly beside the column fixes the count.
  const anchors = flat
    .filter((l) => /^\d{1,2}[.)]?$/.test(l.text.trim()) && l.conf >= 70 && l.box.x1 <= left + height && left - l.box.x1 < height * 8)
    .map((l) => ({ n: Number(/\d+/.exec(l.text)![0]), y: l.box.y0 }))
    .filter((a) => a.y >= run[0].box.y0 - pitch && a.y <= run[run.length - 1].box.y0 + pitch)
  const numberOf = (l: TextLine): number => {
    const own = /^(\d{1,2})\s*[.)]\s+/.exec(clean(l.text))
    if (own) return Number(own[1])
    if (!anchors.length) return 1 + Math.round((l.box.y0 - run[0].box.y0) / pitch)
    const a = anchors.reduce((best, c) => (Math.abs(c.y - l.box.y0) < Math.abs(best.y - l.box.y0) ? c : best))
    return a.n + Math.round((l.box.y0 - a.y) / pitch)
  }
  const out = new Map<number, string>()
  for (const l of run) {
    const n = numberOf(l)
    if (n >= 1 && n <= 99 && !out.has(n)) out.set(n, body(l))
  }
  return out
}

/** The notes that size a conductor. */
export function keynotes(lines: TextLine[]): Map<number, string> {
  return new Map([...sheetNotes(lines)].filter(([, text]) => CONDUCTOR_NOTE.test(text)))
}

/** The conductor notes as the sheet numbers them, one per line, for the
 *  drawing sheet's notes. A number the reading missed keeps its place. */
export function keynoteList(notes: Map<number, string>): string {
  if (!notes.size) return ''
  const out: string[] = []
  for (let n = 1; n <= Math.max(...notes.keys()); n++) out.push(notes.get(n) ?? '(not read from the sheet)')
  return out.join('\n')
}

/** What the wizard says about a reading before anyone has checked it. */
export function summarize(items: ReviewItem[]): string {
  const n = (k: ItemKind) => items.filter((i) => i.kind === k && i.include).length
  const parts: [number, string][] = [
    [n('bus'), 'buses'],
    [n('breaker'), 'breakers'],
    [n('transformer'), 'transformers'],
    [n('fuse') + n('switch'), 'switches'],
    [n('transfer'), 'transfer switches'],
    [n('feeder'), 'feeders'],
    [n('generator'), 'generators'],
    [n('conductor'), 'conductor keynotes'],
  ]
  return parts.filter(([c]) => c > 0).map(([c, l]) => `${c} ${l}`).join(', ')
}
