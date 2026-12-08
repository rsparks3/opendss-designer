import { describe, expect, it } from 'vitest'
import { buildCircuit, feederPitch } from './build'
import { detect } from './detect'
import { reviewItems, type TextLine } from './review'
import { SYNTH_DPI, syntheticOneLine } from './synthetic'

const s = syntheticOneLine()
const draft = detect(s.bm, { dpi: SYNTH_DPI })
const lines: TextLine[] = [
  { text: 'T-1 75 kVA 480-208Y/120', conf: 90, box: { x0: 440, y0: 290, x1: 520, y1: 302 }, vertical: false },
]
const opts = { name: 'test', systemKv: 0.48, utilityKv: 12.47 }

describe('feederPitch', () => {
  it('is the spacing of the drafter’s closest feeders', () => {
    // The panel bus's incoming feed and its first feeder are 50 apart.
    expect(feederPitch(draft)).toBe(50)
  })
})

describe('buildCircuit', () => {
  const items = reviewItems(draft, lines)
  const { circuit, notes, scale } = buildCircuit(draft, items, opts)
  const byName = (name: string) => circuit.nodes.find((n) => n.params.name === name)!
  const count = (type: string) => circuit.nodes.filter((n) => n.type === type).length

  it('makes one element of each thing read', () => {
    expect(count('busbar')).toBe(2)
    expect(count('breaker')).toBe(6)
    expect(count('transformer')).toBe(1)
    expect(count('load')).toBe(4)
    expect(count('vsource')).toBe(1)
    // 50 pixels between neighbours becomes the 100 two symbols need.
    expect(scale).toBe(2)
  })

  it('wires every terminal: no element is left hanging', () => {
    const wired = new Map<string, Set<string>>()
    for (const e of circuit.edges) {
      for (const [id, h] of [[e.source, e.sourceHandle], [e.target, e.targetHandle]] as const) {
        wired.set(id, (wired.get(id) ?? new Set()).add(String(h)))
      }
    }
    for (const n of circuit.nodes) {
      if (n.type === 'busbar') continue
      const want = n.type === 'breaker' || n.type === 'transformer' ? ['t1', 't2'] : ['t1']
      expect([...(wired.get(n.id) ?? [])].sort(), String(n.params.name)).toEqual(want)
    }
  })

  it('carries voltage out from the supply and across the transformer', () => {
    expect(byName('UTILITY').params.basekv).toBe(12.47)
    expect(byName('MSB').params.basekv).toBe(12.47) // no service transformer on this drawing
    const t = byName('T-1').params.windings as { kv: number; kva: number; conn: string }[]
    expect(t.map((w) => w.kva)).toEqual([75, 75])
  })

  it('takes a transformer’s voltages from its own lettering where the system has them', () => {
    const noSource = items.map((i) => (i.kind === 'source' ? { ...i, include: false } : i))
    const built = buildCircuit(draft, noSource, opts)
    const t = built.circuit.nodes.find((n) => n.type === 'transformer')!.params.windings as { kv: number; conn: string }[]
    expect(t.map((w) => w.kv)).toEqual([0.48, 0.208])
    expect(t.map((w) => w.conn)).toEqual(['delta', 'wye'])
    const panel = built.circuit.nodes.filter((n) => n.type === 'busbar').map((n) => n.params.basekv).sort()
    expect(panel).toEqual([0.208, 0.48])
    expect(built.notes.join(' ')).toMatch(/No supply was found/)
  })

  it('says what it had to assume', () => {
    expect(notes.join(' ')).toMatch(/4 feeders to panels came in as loads of 0 kW/)
    expect(circuit.nodes.filter((n) => n.type === 'load').every((n) => n.params.kw === 0)).toBe(true)
  })

  it('centres upright symbols on a busbar handle so wires drop straight', () => {
    for (const n of circuit.nodes) {
      if (n.type === 'busbar' || n.params.rotation) continue
      expect(((n.position!.x + 20) % 20 + 20) % 20, String(n.params.name)).toBe(10)
    }
  })

  it('joins the conductor through a device that is left out', () => {
    const one = items.find((i) => i.name === 'MSB-1')!
    const without = buildCircuit(draft, items.map((i) => (i === one ? { ...i, include: false } : i)), opts)
    expect(without.circuit.nodes.filter((n) => n.type === 'breaker')).toHaveLength(5)
    // Its feeder now hangs straight off the bus.
    const msb = without.circuit.nodes.find((n) => n.params.name === 'MSB')!
    const loads = new Set(without.circuit.nodes.filter((n) => n.type === 'load').map((n) => n.id))
    const direct = without.circuit.edges.filter(
      (e) => (e.source === msb.id && loads.has(e.target)) || (e.target === msb.id && loads.has(e.source)),
    )
    expect(direct).toHaveLength(1)
  })

  it('makes a line of the conductor a keynote is on, sized from its note', () => {
    const feeder = draft.terminals.find((t) => t.kind === 'feeder' && Math.abs(t.x - 160) < 4)!
    const tagged = { ...draft, tags: [{ id: 'k1', x: 160, y: 250, net: feeder.net, box: { x0: 100, y0: 240, x1: 125, y1: 262 } }] }
    const rows = [
      ...items,
      { id: 'k1', family: 'tag' as const, kind: 'conductor' as const, name: '2', confidence: 0.8, box: tagged.tags[0].box, include: true, spec: '(2) SETS (4) #350, (1) #1 GROUND IN 3" CONDUIT.', read: '' },
    ]
    const built = buildCircuit(tagged, rows, opts)
    const lines = built.circuit.edges.filter((e) => e.type === 'line')
    expect(lines).toHaveLength(1)
    expect(lines[0].params).toMatchObject({ length: 100, units: 'ft', normamps: 620, phases: 3 })
    expect(lines[0].params.r1).toBeCloseTo(0.0195 / 1000, 9)
    expect(String(lines[0].params.conductor)).toMatch(/2 × 350 kcmil Cu \(keynote 2/)
    expect(built.notes.join(' ')).toMatch(/1 conductor was sized from the sheet's keynotes/)
    // Nothing else changed: the same elements, the same number of conductors.
    expect(built.circuit.edges).toHaveLength(circuit.edges.length)
  })

  it('says so when a keynote\'s note gives no size it knows', () => {
    const feeder = draft.terminals.find((t) => t.kind === 'feeder')!
    const tagged = { ...draft, tags: [{ id: 'k1', x: feeder.x, y: feeder.y - 30, net: feeder.net, box: { x0: 0, y0: 0, x1: 20, y1: 20 } }] }
    const rows = [...items, { id: 'k1', family: 'tag' as const, kind: 'conductor' as const, name: '3', confidence: 0.8, box: tagged.tags[0].box, include: true, spec: '(4) #/0, (1) #6 GROUND', read: '' }]
    const built = buildCircuit(tagged, rows, opts)
    expect(built.circuit.edges.some((e) => e.type === 'line')).toBe(false)
    expect(built.notes.join(' ')).toMatch(/No conductor size could be worked out for keynote 3/)
  })
})
