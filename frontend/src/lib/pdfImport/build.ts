// The checked reading of a scanned one-line, as a circuit the editor opens.
//
// Every element lands where it was on the sheet, scaled so the closest pair
// of feeders on a bus has room for two symbols side by side. The scan is
// then laid behind the drawing at the same scale, so what was read can be
// compared with what was drawn, element by element.
//
// What a one-line does not say is filled in with a value that is plainly a
// placeholder, never a guess dressed as data: a feeder to a panel becomes a
// load of 0 kW, a transformer with no legible rating keeps the default one
// and is listed in the import's notes. Conductors come in as ideal wires:
// the sheet gives sizes by keynote and no lengths.

import { NODE_SIZE, SYMBOL_PITCH } from '../defaults'
import { SCHEMA_VERSION } from '../schema'
import { conductorLabel, parseConductor } from './conductors'
import type { CircuitEdgeJSON, CircuitJSON, CircuitNodeJSON, Params } from '../../types/circuit'
import type { Box, Draft } from './detect'
import type { ReviewItem } from './review'

export interface BuildOptions {
  name: string
  /** Line-to-line kV of the service the drawing shows (the main bus). */
  systemKv: number
  /** Line-to-line kV on the utility side of the service transformer. */
  utilityKv: number
}

export interface BuildResult {
  circuit: CircuitJSON
  /** Flow units per bitmap pixel: where to lay the scan behind the drawing. */
  scale: number
  /** What was assumed, for the user to put right. */
  notes: string[]
}

/** Flow units between neighbouring feeders: two 40-wide symbols and their
 *  labels. */
const PITCH = 100
const snap = (v: number) => Math.round(v / 10) * 10
/** The nearest busbar-handle position: 10, 30, 50, … */
const onPitch = (v: number) => Math.round((v - SYMBOL_PITCH / 2) / SYMBOL_PITCH) * SYMBOL_PITCH + SYMBOL_PITCH / 2
const mid = (b: Box) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 })

interface Endpoint {
  node: string
  handle: string
  /** Where the terminal is, in flow units. */
  x: number
  y: number
}

/** The spacing of the closest-packed feeders, in bitmap pixels. */
export function feederPitch(draft: Draft): number | null {
  const byNet = new Map<number, number[]>()
  const add = (net: number, x: number) => byNet.set(net, [...(byNet.get(net) ?? []), x])
  for (const d of draft.devices) if (d.o === 'v') for (const n of d.nets) add(n, mid(d.box).x)
  for (const t of draft.terminals) if (t.dir === 'down') add(t.net, t.x)
  const gaps: number[] = []
  for (const xs of byNet.values()) {
    xs.sort((a, b) => a - b)
    for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > 4) gaps.push(xs[i] - xs[i - 1])
  }
  // Neighbouring feeders, not a feeder and something drawn beside it.
  const real = gaps.filter((g) => g >= 0.2 * draft.dpi).sort((a, b) => a - b)
  if (real.length < 3) return null
  // The lower quartile is the spacing the drafter used within a panel.
  return real[Math.floor(real.length * 0.25)]
}

export function buildCircuit(draft: Draft, items: ReviewItem[], opts: BuildOptions): BuildResult {
  const pitch = feederPitch(draft)
  const scale = pitch ? Math.min(3, Math.max(0.15, PITCH / pitch)) : 200 / draft.dpi
  const k = scale
  const item = new Map(items.map((i) => [i.id, i]))
  const on = (id: string): ReviewItem | null => {
    const it = item.get(id)
    return it && it.include ? it : null
  }
  const nodes: CircuitNodeJSON[] = []
  const edges: CircuitEdgeJSON[] = []
  const notes: string[] = []
  const ends = new Map<number, Endpoint[]>()
  const attach = (net: number, e: Endpoint) => ends.set(net, [...(ends.get(net) ?? []), e])

  // --- voltages: out from the supply, changing at each transformer ---
  const netKv = new Map<number, number>()
  const source = draft.terminals.find((t) => on(t.id)?.kind === 'source')
  const links = draft.devices.filter((d) => on(d.id))
  const ats = draft.switches.filter((s) => on(s.id))
  const mainBus = [...draft.nets].filter((n) => n.bus).sort((a, b) => b.bus!.b - b.bus!.a - (a.bus!.b - a.bus!.a))[0]
  const seeds: [number, number][] = []
  if (source) seeds.push([source.net, opts.utilityKv])
  else if (mainBus) seeds.push([mainBus.id, opts.systemKv])
  const guessed: string[] = []
  const spread = (from: [number, number][]) => {
    const queue = [...from]
    for (const [net, kv] of from) netKv.set(net, kv)
    while (queue.length) {
      const [net, kv] = queue.shift()!
      const step = (other: number, next: number) => {
        if (netKv.has(other)) return
        netKv.set(other, next)
        queue.push([other, next])
      }
      for (const d of links) {
        if (d.nets[0] !== net && d.nets[1] !== net) continue
        const other = d.nets[0] === net ? d.nets[1] : d.nets[0]
        const it = on(d.id)!
        if (it.kind !== 'transformer') {
          step(other, kv)
          continue
        }
        if (it.kv && it.kv2) {
          // Whichever winding is this side's voltage, the far side is the other.
          step(other, Math.abs(kv - it.kv) <= Math.abs(kv - it.kv2) ? it.kv2 : it.kv)
        } else if (source && net === source.net) {
          step(other, opts.systemKv)
        } else {
          if (!netKv.has(other)) guessed.push(it.name)
          step(other, kv)
        }
      }
      for (const sw of ats) {
        if (!sw.ports.some((p) => p.net === net)) continue
        for (const p of sw.ports) step(p.net, kv)
      }
    }
  }
  spread(seeds)
  // Anything the supply does not reach (a generator behind an open transfer
  // switch reaches it through the switch; a stray fragment does not).
  for (const n of draft.nets) if (!netKv.has(n.id)) spread([[n.id, opts.systemKv]])
  const kvOf = (net: number): number => netKv.get(net) ?? opts.systemKv
  if (guessed.length) {
    notes.push(`No voltages were read for ${list(guessed)}: both windings are set to the voltage feeding them.`)
  }

  // --- buses ---
  const bar = new Map<number, { id: string; x: number; y: number; count: number; used: Set<string> }>()
  for (const net of draft.nets) {
    const it = on(`n${net.id}`)
    if (!net.bus || !it) continue
    const x = Math.round((net.bus.a * k) / SYMBOL_PITCH) * SYMBOL_PITCH
    const width = Math.max(60, Math.round(((net.bus.b - net.bus.a) * k) / SYMBOL_PITCH) * SYMBOL_PITCH)
    const y = snap(net.bus.c * k - NODE_SIZE.busbar.h / 2)
    const id = `pdf_${it.id}`
    nodes.push({ id, type: 'busbar', position: { x, y }, width, params: { name: it.name, basekv: kvOf(net.id) } })
    bar.set(net.id, { id, x, y, count: Math.max(2, Math.floor(width / SYMBOL_PITCH)), used: new Set() })
  }

  // --- a symbol with one or two terminals, where it was drawn ---
  const place = (
    id: string,
    type: CircuitNodeJSON['type'],
    centre: { x: number; y: number },
    params: Params,
    rotation: 0 | 270,
  ): { x: number; y: number; w: number; h: number } => {
    const size = NODE_SIZE[type]
    const w = rotation ? size.h : size.w
    const h = rotation ? size.w : size.h
    // An upright symbol's terminals are on its centre line, and a busbar's
    // handles are every 20 from 10: centred on one, its wire drops straight.
    const x = rotation ? snap(centre.x - w / 2) : onPitch(centre.x) - w / 2
    const y = snap(centre.y - h / 2)
    nodes.push({ id, type, position: { x, y }, params: rotation ? { ...params, rotation } : params })
    return { x, y, w, h }
  }
  /** Where terminals t1 and t2 of a two-terminal symbol are. */
  const terminalsOf = (box: { x: number; y: number; w: number; h: number }, rotation: 0 | 270) =>
    rotation
      ? { t1: { x: box.x, y: box.y + box.h / 2 }, t2: { x: box.x + box.w, y: box.y + box.h / 2 } }
      : { t1: { x: box.x + box.w / 2, y: box.y }, t2: { x: box.x + box.w / 2, y: box.y + box.h } }

  // --- devices ---
  const unrated: string[] = []
  for (const d of draft.devices) {
    const it = on(d.id)
    if (!it) {
      // Left out: the conductor carries straight on.
      attach(d.nets[0], { node: '', handle: `join:${d.id}`, x: 0, y: 0 })
      attach(d.nets[1], { node: '', handle: `join:${d.id}`, x: 0, y: 0 })
      continue
    }
    const id = `pdf_${it.id}`
    const rotation = d.o === 'h' ? 270 : 0
    const c = mid(d.box)
    const centre = { x: c.x * k, y: c.y * k }
    const kv1 = kvOf(d.nets[0])
    const kv2 = kvOf(d.nets[1])
    let type: CircuitNodeJSON['type']
    let params: Params
    if (it.kind === 'transformer') {
      type = 'transformer'
      if (!it.kva) unrated.push(it.name)
      const kva = it.kva ?? 500
      const hi = Math.max(kv1, kv2)
      params = {
        name: it.name,
        phases: 3,
        xhl: 5.75,
        pctloadloss: 1,
        windings: [
          { kv: kv1, kva, conn: kv1 === hi && kv1 !== kv2 ? 'delta' : 'wye' },
          { kv: kv2, kva, conn: kv2 === hi && kv1 !== kv2 ? 'delta' : 'wye' },
        ],
      }
    } else if (it.kind === 'fuse') {
      type = 'fuse'
      const amps = it.amps ?? 100
      params = { name: it.name, closed: true, phases: 3, ratedcurrent: amps, fusecurve: 'tlink', delay: 0, normamps: amps, interruptingka: 10 }
    } else {
      type = 'breaker'
      params = { name: it.name, closed: true, phases: 3, normamps: it.amps ?? 100, interruptingka: 65 }
    }
    const box = place(id, type, centre, params, rotation)
    const t = terminalsOf(box, rotation)
    attach(d.nets[0], { node: id, handle: 't1', ...t.t1 })
    attach(d.nets[1], { node: id, handle: 't2', ...t.t2 })
  }
  if (unrated.length) notes.push(`No kVA was read for ${list(unrated)}: set to 500 kVA as a placeholder.`)

  // --- transfer switches: a normal leg and an emergency leg onto one load ---
  // Two interlocked switches are what a transfer switch is, and drawn as
  // two the studies already understand it: the emergency leg is an open tie
  // that the contingency study closes when the normal source is lost.
  for (const sw of draft.switches) {
    const it = on(sw.id)
    if (!it) continue
    const c = mid(sw.box)
    const centre = { x: c.x * k, y: c.y * k }
    const load = sw.ports.find((p) => p.side === 'bottom') ?? sw.ports[sw.ports.length - 1]
    const normal = sw.ports.find((p) => p !== load && p.side === 'top') ?? sw.ports.find((p) => p !== load)!
    const emergency = sw.ports.find((p) => p !== load && p !== normal) ?? normal
    const amps = it.amps ?? 100
    const leg = (suffix: 'N' | 'E', dx: number, net: number, closed: boolean) => {
      const id = `pdf_${it.id}_${suffix}`
      const params: Params = {
        name: `${it.name}-${suffix}`,
        closed,
        phases: 3,
        normamps: amps,
        interruptingka: 65,
        transfer: it.name,
        ...(closed ? {} : { tie: true }),
      }
      const box = place(id, 'breaker', { x: centre.x + dx, y: centre.y }, params, 0)
      const t = terminalsOf(box, 0)
      attach(net, { node: id, handle: 't1', ...t.t1 })
      attach(load.net, { node: id, handle: 't2', ...t.t2 })
      return box
    }
    const side = emergency.x >= normal.x ? 1 : -1
    const n = leg('N', -50 * side, normal.net, true)
    const e = leg('E', 50 * side, emergency.net, false)
    const x0 = Math.min(n.x, e.x) - 40
    const y0 = n.y - 30
    nodes.push({
      id: `pdf_${it.id}_zone`,
      type: 'zone',
      position: { x: snap(x0), y: snap(y0) },
      width: snap(Math.max(n.x, e.x) + 40 + 80 - x0),
      height: 130,
      params: { label: `${it.name}${it.amps ? ` · ${it.amps} A` : ''} · transfer switch`, color: 'amber' },
    })
  }

  // --- what a conductor ends at ---
  const unloaded: string[] = []
  for (const t of draft.terminals) {
    const it = on(t.id)
    if (!it) continue
    const id = `pdf_${it.id}`
    const kv = kvOf(t.net)
    const sideways = t.dir === 'right' || t.dir === 'left'
    const tip = { x: t.x * k, y: t.y * k }
    if (it.kind === 'source') {
      // A source's terminal is at its foot: it sits above a conductor that
      // runs up to it.
      const size = NODE_SIZE.vsource
      const box = place(id, 'vsource', { x: tip.x, y: tip.y - size.h / 2 - 10 }, {
        name: it.name, basekv: it.kv ?? opts.utilityKv, pu: 1.0, angle: 0, phases: 3, mvasc3: 250, mvasc1: 250,
      }, 0)
      attach(t.net, { node: id, handle: 't1', x: box.x + box.w / 2, y: box.y + box.h })
      continue
    }
    const type = it.kind === 'generator' ? 'generator' : 'load'
    const size = NODE_SIZE[type]
    const rotation = sideways ? 270 : 0
    const centre = sideways ? { x: tip.x + size.h / 2 + 10, y: tip.y } : { x: tip.x, y: tip.y + size.h / 2 + 10 }
    let params: Params
    if (type === 'generator') {
      const kw = it.kw ?? 100
      params = {
        name: it.name, kv: it.kv ?? kv, kw, pf: 0.8, kva: Math.round(kw / 0.8), phases: 3, conn: 'wye', model: 1, vpu: 1.0,
        standby: true,
      }
      if (!it.kw) notes.push(`No kW was read for generator ${it.name}: set to 100 kW as a placeholder.`)
    } else {
      params = { name: it.name, kv, kw: it.kw ?? 0, pf: 0.9, phases: 3, conn: 'wye', model: 1 }
      if (!it.kw) unloaded.push(it.name)
    }
    const box = place(id, type, centre, params, rotation)
    const at = rotation ? { x: box.x, y: box.y + box.h / 2 } : { x: box.x + box.w / 2, y: box.y }
    attach(t.net, { node: id, handle: 't1', ...at })
  }
  if (unloaded.length) {
    notes.push(
      `${unloaded.length} feeder${unloaded.length === 1 ? '' : 's'} to panels came in as loads of 0 kW: ` +
        'a one-line does not give demand, so enter it from the panel schedules.',
    )
  }

  // --- conductors: every terminal on a net to its bus, or to each other ---
  // A device left out joins the nets either side of it into one.
  const joined = new Map<number, number>()
  const root = (n: number): number => {
    let r = n
    while (joined.has(r)) r = joined.get(r)!
    return r
  }
  const joins = new Map<string, number[]>()
  for (const [net, list] of ends) {
    for (const e of list) if (!e.node) joins.set(e.handle, [...(joins.get(e.handle) ?? []), net])
  }
  for (const pair of joins.values()) {
    if (pair.length === 2 && root(pair[0]) !== root(pair[1])) joined.set(root(pair[0]), root(pair[1]))
  }
  const grouped = new Map<number, { ends: Endpoint[]; nets: number[] }>()
  for (const net of draft.nets) {
    const r = root(net.id)
    const g = grouped.get(r) ?? { ends: [], nets: [] }
    g.nets.push(net.id)
    g.ends.push(...(ends.get(net.id) ?? []).filter((e) => e.node))
    grouped.set(r, g)
  }
  let wire = 0
  const stubbed: string[] = []
  /** The conductor that reaches each terminal, to size from a keynote. */
  const edgeAt = new Map<string, CircuitEdgeJSON>()
  const connect = (a: Endpoint | { node: string; handle: string }, b: Endpoint) => {
    const edge: CircuitEdgeJSON = { id: `pdf_w${++wire}`, type: 'wire', source: a.node, sourceHandle: a.handle, target: b.node, targetHandle: b.handle, params: {} }
    edges.push(edge)
    edgeAt.set(`${b.node}:${b.handle}`, edge)
    if (!edgeAt.has(`${a.node}:${a.handle}`)) edgeAt.set(`${a.node}:${a.handle}`, edge)
  }
  for (const g of grouped.values()) {
    const bars = g.nets.map((n) => bar.get(n)).filter((b) => b != null)
    if (bars.length) {
      for (const e of g.ends) {
        // The bar nearest the terminal, and the free handle nearest on it.
        const b = bars.reduce((best, c) =>
          Math.abs(e.y - c.y) + clampDist(e.x, c.x, c.x + c.count * SYMBOL_PITCH) <
          Math.abs(e.y - best.y) + clampDist(e.x, best.x, best.x + best.count * SYMBOL_PITCH)
            ? c
            : best,
        )
        const row = e.y < b.y + NODE_SIZE.busbar.h / 2 ? 'b' : 'c'
        const want = Math.round((e.x - b.x - SYMBOL_PITCH / 2) / SYMBOL_PITCH)
        let pick = -1
        for (let off = 0; off < b.count && pick < 0; off++) {
          for (const i of [want - off, want + off]) {
            if (i >= 0 && i < b.count && !b.used.has(`${row}${i}`)) {
              pick = i
              break
            }
          }
        }
        if (pick < 0) pick = Math.min(b.count - 1, Math.max(0, want))
        b.used.add(`${row}${pick}`)
        connect({ node: b.id, handle: `${row}${pick}` }, e)
      }
      // Two bars on one net (a bus drawn in two pieces) are tied together.
      for (let i = 1; i < bars.length; i++) {
        edges.push({ id: `pdf_w${++wire}`, type: 'wire', source: bars[0].id, sourceHandle: 'c0', target: bars[i].id, targetHandle: 'b0', params: {} })
      }
    } else if (g.ends.length >= 2) {
      const [hub, ...rest] = [...g.ends].sort((p, q) => p.y - q.y || p.x - q.x)
      for (const e of rest) connect(hub, e)
    } else if (g.ends.length === 1 && g.ends[0].handle === 't2') {
      // A device with a conductor leaving it that reaches nothing: the
      // feeder's arrowhead was not recognised. It fed something, so it gets
      // the same placeholder a recognised feeder does.
      const e = g.ends[0]
      const owner = nodes.find((n) => n.id === e.node)
      const sideways = owner?.params.rotation === 270
      const size = NODE_SIZE.load
      const id = `${e.node}_load`
      const name = `${String(owner?.params.name ?? 'FEEDER')}-LOAD`
      const centre = sideways ? { x: e.x + 40 + size.h / 2, y: e.y } : { x: e.x, y: e.y + 40 + size.h / 2 }
      const box = place(id, 'load', centre, { name, kv: kvOf(g.nets[0]), kw: 0, pf: 0.9, phases: 3, conn: 'wye', model: 1 }, sideways ? 270 : 0)
      connect(e, { node: id, handle: 't1', x: box.x, y: box.y })
      stubbed.push(name)
    }
  }
  if (stubbed.length) {
    notes.push(
      `${stubbed.length} device${stubbed.length === 1 ? ' feeds' : 's feed'} nothing that could be read ` +
        `(${list(stubbed.map((n) => n.replace(/-LOAD$/, '')))}): a 0 kW load was put below each to stand for whatever it serves.`,
    )
  }

  // --- keynotes: the conductor a tag is on becomes a line of that size ---
  // The tag sits on one stretch of a net; the terminal nearest it is the
  // end of that stretch, and the conductor reaching that terminal is the
  // one the note describes. Length is not on a one-line: 100 ft stands in.
  let sized = 0
  const unsized: string[] = []
  const wireNames = new Set<string>()
  const wireName = (base: string): string => {
    let name = base
    for (let i = 2; wireNames.has(name.toLowerCase()); i++) name = `${base}-${i}`
    wireNames.add(name.toLowerCase())
    return name
  }
  for (const tag of draft.tags) {
    const it = on(tag.id)
    if (!it) continue
    const spec = (it.spec ?? '').trim()
    const c = spec ? parseConductor(spec) : null
    if (!c) {
      if (spec || it.name) unsized.push(it.name || '?')
      continue
    }
    const g = grouped.get(root(tag.net))
    const at = { x: tag.x * k, y: tag.y * k }
    const near = [...(g?.ends ?? [])].sort((p, q) => Math.hypot(p.x - at.x, p.y - at.y) - Math.hypot(q.x - at.x, q.y - at.y))[0]
    const edge = near ? edgeAt.get(`${near.node}:${near.handle}`) : undefined
    if (!edge || edge.type === 'line') continue
    const owner = nodes.find((n) => n.id === near.node)
    edge.type = 'line'
    edge.params = {
      name: wireName(`W-${String(owner?.params.name ?? 'X')}`.slice(0, 56)),
      phases: 3,
      length: 100,
      units: 'ft',
      // Ohms per foot. Zero sequence is not in the table: three times the
      // positive sequence is the usual stand-in for a feeder in conduit.
      r1: +(c.r1 / 1000).toPrecision(4),
      x1: +(c.x1 / 1000).toPrecision(4),
      r0: +((c.r1 * 3) / 1000).toPrecision(4),
      x0: +((c.x1 * 3) / 1000).toPrecision(4),
      normamps: c.ampacity,
      conductor: `${conductorLabel(c)} Cu (keynote ${it.name}: ${spec})`,
    }
    sized++
  }
  if (sized) {
    notes.push(
      `${sized} conductor${sized === 1 ? ' was' : 's were'} sized from the sheet's keynotes (copper, 75 °C ampacity, ` +
        'impedance in steel conduit). Each is 100 ft long as a placeholder: enter the real lengths.',
    )
  }
  if (unsized.length) notes.push(`No conductor size could be worked out for keynote${unsized.length === 1 ? '' : 's'} ${list([...new Set(unsized)])}.`)

  // A symbol nothing reaches was read from lettering, not from the drawing.
  const wired = new Set(edges.flatMap((e) => [e.source, e.target]))
  const kept = nodes.filter((n) => n.type === 'zone' || wired.has(n.id))
  const dropped = nodes.length - kept.length
  if (dropped) notes.push(`${dropped} element${dropped === 1 ? '' : 's'} joined to nothing ${dropped === 1 ? 'was' : 'were'} left out.`)
  if (!source) notes.push('No supply was found on the drawing: add a source before solving.')

  return {
    circuit: {
      version: SCHEMA_VERSION,
      name: opts.name,
      nodes: kept,
      edges,
      busNames: {},
      loadShapes: {},
      voltageBases: [...new Set([...netKv.values()])].sort((a, b) => b - a),
    },
    scale,
    notes,
  }
}

const clampDist = (v: number, lo: number, hi: number): number => (v < lo ? lo - v : v > hi ? v - hi : 0)

function list(names: string[]): string {
  if (names.length <= 4) return names.join(', ')
  return `${names.slice(0, 4).join(', ')} and ${names.length - 4} more`
}
