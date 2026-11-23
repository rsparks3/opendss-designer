import { describe, expect, it } from 'vitest'
import type { AppEdge, AppNode } from '../store/circuitStore'
import {
  fromLocal,
  haversine,
  layoutFromLengths,
  layoutFromOneLine,
  lengthTable,
  lineMetres,
  placeTargets,
  roundLength,
  toLocal,
  type Local,
} from './mapWizard'

const node = (id: string, type: string, x: number, y: number, params: Record<string, unknown> = {}): AppNode =>
  ({ id, type, position: { x, y }, data: { params: { name: id.toUpperCase(), ...params } } }) as AppNode
const edge = (id: string, source: string, target: string, type = 'wire', params: Record<string, unknown> = {}): AppEdge =>
  ({ id, source, target, type, data: { params } }) as AppEdge

// src --- bus_a --[line 400 m]-- brk --- bus_b --- xf --- load
const nodes = [
  node('src', 'vsource', 0, 0),
  node('bus_a', 'busbar', 0, 100),
  node('brk', 'breaker', 0, 200),
  node('bus_b', 'busbar', 300, 200),
  node('xf', 'transformer', 300, 300),
  node('ld', 'load', 300, 400),
  node('note', 'note', 900, 900),
]
const edges = [
  edge('w1', 'src', 'bus_a'),
  edge('w2', 'bus_a', 'brk'),
  edge('ln', 'brk', 'bus_b', 'line', { length: 0.4, units: 'km' }),
  edge('w3', 'bus_b', 'xf'),
  edge('w4', 'xf', 'ld'),
]
const near = (a: Local, b: Local, tol = 0.5) => Math.hypot(a.e - b.e, a.n - b.n) < tol

describe('map wizard geometry', () => {
  it('converts local metres to longitude/latitude and back', () => {
    const anchor = { lon: -111.93, lat: 33.42 }
    const p = fromLocal({ e: 250, n: -120 }, anchor)
    const back = toLocal(p, anchor)
    expect(back.e).toBeCloseTo(250, 6)
    expect(back.n).toBeCloseTo(-120, 6)
    expect(haversine(anchor, p)).toBeCloseTo(Math.hypot(250, 120), 0)
  })

  it('reads line lengths in any OpenDSS unit', () => {
    expect(lineMetres({ length: 0.4, units: 'km' })).toBe(400)
    expect(lineMetres({ length: 1000, units: 'ft' })).toBeCloseTo(304.8)
    expect(lineMetres({ length: 2, units: 'none' })).toBeNull()
    expect(lineMetres({})).toBeNull()
    expect(roundLength(123.456)).toBe(123)
    expect(roundLength(0.40012)).toBe(0.4)
  })
})

describe('placeTargets', () => {
  it('asks for busbars, line ends and standing equipment; not loads, notes or in-between devices', () => {
    const t = placeTargets(nodes, edges)
    expect(t.sort()).toEqual(['brk', 'bus_a', 'bus_b', 'src', 'xf'])
  })
})

describe('layoutFromOneLine', () => {
  it('scales the drawing to the width asked, north up, centred on the site', () => {
    const ids = placeTargets(nodes, edges)
    const out = layoutFromOneLine(nodes, ids, new Map(), { spanMetres: 400, rotationDeg: 0 })
    expect(out.size).toBe(ids.length)
    // the whole drawing (notes aside) is 400 px at its widest: 1 m per px
    const a = out.get('bus_a')!
    const b = out.get('bus_b')!
    expect(b.e - a.e).toBeCloseTo(300)
    expect(b.n - a.n).toBeCloseTo(-100) // further down the page is further south
    // centred on the drawing's middle (x 150 px)
    expect(out.get('src')!.e).toBeCloseTo(-150)
  })

  it('turns the drawing clockwise', () => {
    const out = layoutFromOneLine(nodes, ['bus_a', 'bus_b'], new Map(), { spanMetres: 400, rotationDeg: 90 })
    const a = out.get('bus_a')!
    const b = out.get('bus_b')!
    // east on the page becomes south on the ground; down the page, west
    expect(b.n - a.n).toBeCloseTo(-300)
    expect(b.e - a.e).toBeCloseTo(-100)
  })

  it('fits the drawing to two places already given and only returns the rest', () => {
    const fixed = new Map<string, Local>([
      ['bus_a', { e: 0, n: 0 }],
      ['bus_b', { e: 0, n: -600 }], // the drawing turned and doubled
    ])
    const out = layoutFromOneLine(nodes, ['bus_a', 'bus_b', 'brk', 'xf'], fixed, { spanMetres: 1, rotationDeg: 0 })
    expect([...out.keys()].sort()).toEqual(['brk', 'xf'])
    // brk is drawn 100 px below bus_a, a third of the way to bus_b along the
    // page's vertical; the fit is a similarity, so distances stay in proportion
    const brk = out.get('brk')!
    const d = Math.hypot(brk.e, brk.n)
    expect(d).toBeGreaterThan(150)
    expect(d).toBeLessThan(250)
  })

  it('shifts the drawing onto a single place given', () => {
    const fixed = new Map<string, Local>([['bus_a', { e: 1000, n: 1000 }]])
    const out = layoutFromOneLine(nodes, ['bus_a', 'brk'], fixed, { spanMetres: 400, rotationDeg: 0 })
    expect(out.has('bus_a')).toBe(false)
    expect(near(out.get('brk')!, { e: 1000, n: 900 })).toBe(true)
  })
})

describe('layoutFromLengths', () => {
  it('puts the ends of a 400 m line about 400 m apart and keeps fixed places', () => {
    const ids = placeTargets(nodes, edges)
    const fixed = new Map<string, Local>([['bus_a', { e: 0, n: 0 }]])
    const out = layoutFromLengths(nodes, edges, ids, fixed, { spanMetres: 300, rotationDeg: 0 })
    expect(out.has('bus_a')).toBe(false)
    const brk = out.get('brk')!
    const busB = out.get('bus_b')!
    const d = Math.hypot(busB.e - brk.e, busB.n - brk.n)
    expect(d).toBeGreaterThan(340)
    expect(d).toBeLessThan(460)
    // the breaker sits by its switchgear bus, not out along the line
    expect(Math.hypot(brk.e, brk.n)).toBeLessThan(40)
  })
})

describe('lengthTable', () => {
  it('compares the entered length with the routed map distance, in the line units', () => {
    const anchor = { lon: 0, lat: 0 }
    const at: Record<string, Local> = { brk: { e: 0, n: 0 }, bus_b: { e: 300, n: 400 } }
    const rows = lengthTable(
      edges,
      (id) => (at[id] ? fromLocal(at[id], anchor) : null),
      () => [fromLocal({ e: 300, n: 0 }, anchor)], // a bend at the corner: 300 + 400 m
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].enteredM).toBe(400)
    expect(rows[0].mapM).toBeCloseTo(700, -1)
    expect(rows[0].units).toBe('km')
    expect(rows[0].mapInUnits).toBeCloseTo(0.7, 2)
  })

  it('skips reactors and lines with an end off the map', () => {
    const more = [...edges, edge('rx', 'bus_a', 'bus_b', 'line', { reactor: true })]
    const rows = lengthTable(more, (id) => (id === 'bus_a' || id === 'bus_b' ? { lon: 0, lat: 0 } : null), () => [])
    expect(rows).toHaveLength(0)
  })
})
