import { describe, expect, it } from 'vitest'
import { applyFixes, proposeFixes, terminalAt, type Finding } from './fixes'
import type { CircuitJSON } from '../../types/circuit'

const node = (id: string, type: string, x: number, y: number, params: Record<string, unknown> = {}, width?: number) =>
  ({ id, type, position: { x, y }, params: { name: id.toUpperCase(), ...params }, ...(width ? { width } : {}) }) as CircuitJSON['nodes'][number]
const wire = (id: string, source: string, sh: string, target: string, th: string) =>
  ({ id, type: 'wire', source, sourceHandle: sh, target, targetHandle: th, params: {} }) as CircuitJSON['edges'][number]

/** A bus with one breaker wired to it, and a second breaker below the bus
 *  whose lead was lost, with its load. */
const circuit = (): CircuitJSON => ({
  version: 4,
  name: 't',
  busNames: {},
  loadShapes: {},
  nodes: [
    node('src', 'vsource', 190, 0),
    node('bus', 'busbar', 100, 100, {}, 240),
    node('b1', 'breaker', 110, 160),
    node('l1', 'load', 110, 260),
    node('b2', 'breaker', 250, 160),
    node('l2', 'load', 250, 260),
    node('scrap', 'busbar', 900, 900, {}, 80),
    node('gen', 'generator', 600, 100),
    node('gb', 'breaker', 600, 200),
  ],
  edges: [
    wire('e0', 'src', 't1', 'bus', 'b5'),
    wire('e1', 'bus', 'c0', 'b1', 't1'),
    wire('e2', 'b1', 't2', 'l1', 't1'),
    wire('e3', 'b2', 't2', 'l2', 't1'),
    wire('e4', 'gen', 't1', 'gb', 't1'),
  ],
})
const findings: Finding[] = [
  { severity: 'error', code: 'unconnected-terminal', message: "Breaker 'B2' terminal t1 is not connected.", nodeId: 'b2' },
  { severity: 'warning', code: 'island', message: "'B2' is not electrically connected to a source.", nodeId: 'b2' },
  { severity: 'warning', code: 'island', message: "'L2' is not electrically connected to a source.", nodeId: 'l2' },
  { severity: 'warning', code: 'island', message: "'SCRAP' is not electrically connected to a source.", nodeId: 'scrap' },
  { severity: 'warning', code: 'island', message: "'GEN' is not electrically connected to a source.", nodeId: 'gen' },
  { severity: 'warning', code: 'island', message: "'GB' is not electrically connected to a source.", nodeId: 'gb' },
  { severity: 'warning', code: 'default-rating', message: 'Something else.', nodeId: 'b1' },
]

describe('terminalAt', () => {
  it('puts t1 at the top and t2 at the foot of an upright symbol', () => {
    const b = node('b', 'breaker', 100, 200)
    expect(terminalAt(b, 't1')).toEqual({ x: 120, y: 200, side: 'top' })
    expect(terminalAt(b, 't2')).toEqual({ x: 120, y: 260, side: 'bottom' })
  })
  it('turns with the symbol, and knows a source hangs from its foot', () => {
    expect(terminalAt(node('b', 'breaker', 100, 200, { rotation: 270 }), 't1').side).toBe('left')
    expect(terminalAt(node('s', 'vsource', 0, 0), 't1').side).toBe('bottom')
  })
})

describe('proposeFixes', () => {
  const fixes = proposeFixes(circuit(), findings)

  it('wires a loose terminal to the bus it points at', () => {
    const f = fixes.find((x) => x.kind === 'connect')!
    expect(f.title).toMatch(/Breaker B2 is not connected on its supply side/)
    expect(f.detail).toMatch(/bus BUS/)
    expect(f.recommended).toBe(true)
    const fixed = f.apply!(circuit())
    const e = fixed.edges.at(-1)!
    expect([e.source, e.target, e.targetHandle]).toEqual(['bus', 'b2', 't1'])
    // The handle under the breaker, on the row facing it, and not b1's.
    expect(e.sourceHandle).toBe('c8')
  })

  it('does not also offer to remove what that wire rescues', () => {
    expect(fixes.some((x) => x.kind === 'remove' && x.nodeIds.includes('l2'))).toBe(false)
  })

  it('offers to remove a scrap, ticked', () => {
    const f = fixes.find((x) => x.nodeIds.includes('scrap'))!
    expect(f.kind).toBe('remove')
    expect(f.recommended).toBe(true)
  })

  it('explains a generator behind an open transfer switch instead of removing it', () => {
    const f = fixes.find((x) => x.nodeIds.includes('gen'))!
    expect(f.kind).toBe('note')
    expect(f.apply).toBeUndefined()
    expect(f.detail).toMatch(/Nothing to fix/)
  })

  it('passes on what it has no fix for, and puts errors first', () => {
    expect(fixes.some((x) => x.kind === 'note' && x.title === 'Something else.')).toBe(true)
    expect(fixes[0].severity).toBe('error')
  })

  it('removes an element with no bus to wire it to', () => {
    const far = circuit()
    far.nodes = far.nodes.map((n) => (n.id === 'b2' ? { ...n, position: { x: 2000, y: 160 } } : n))
    const f = proposeFixes(far, findings.slice(0, 1))[0]
    expect(f.kind).toBe('remove')
    expect(f.apply!(far).nodes.some((n) => n.id === 'b2')).toBe(false)
  })
})

describe('applyFixes', () => {
  it('applies only what was chosen', () => {
    const c = circuit()
    const fixes = proposeFixes(c, findings)
    const connect = fixes.find((x) => x.kind === 'connect')!
    const scrap = fixes.find((x) => x.nodeIds.includes('scrap'))!
    const one = applyFixes(c, fixes, new Set([connect.id]))
    expect(one.edges).toHaveLength(c.edges.length + 1)
    expect(one.nodes.some((n) => n.id === 'scrap')).toBe(true)
    const both = applyFixes(c, fixes, new Set([connect.id, scrap.id]))
    expect(both.nodes.some((n) => n.id === 'scrap')).toBe(false)
    expect(applyFixes(c, fixes, new Set())).toEqual(c)
  })
})
