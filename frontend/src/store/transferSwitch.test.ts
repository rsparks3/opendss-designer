import { beforeEach, describe, expect, it } from 'vitest'
import { toCircuitJSON, useCircuitStore } from './circuitStore'
import { migrateCircuit, SCHEMA_VERSION } from '../lib/schema'

const store = () => useCircuitStore.getState()

describe('transfer switch', () => {
  beforeEach(() => store().clearAll())

  it('is a closed normal leg and an open emergency tie sharing a load side', () => {
    const name = store().addTransferSwitchAt({ x: 400, y: 300 })
    const legs = store().nodes.filter((n) => n.data.params.transfer === name)
    expect(legs.map((n) => n.data.params.name).sort()).toEqual([`${name}-E`, `${name}-N`])
    const normal = legs.find((n) => n.data.params.name === `${name}-N`)!
    const emergency = legs.find((n) => n.data.params.name === `${name}-E`)!
    expect(normal.data.params.closed).toBe(true)
    expect(emergency.data.params.closed).toBe(false)
    expect(emergency.data.params.tie).toBe(true)
    expect(store().edges).toHaveLength(1)
    expect([store().edges[0].sourceHandle, store().edges[0].targetHandle]).toEqual(['t2', 't2'])
    expect(store().nodes.filter((n) => n.type === 'zone')).toHaveLength(1)
  })

  it('names a second one differently', () => {
    expect(store().addTransferSwitchAt({ x: 0, y: 0 })).toBe('ATS-1')
    expect(store().addTransferSwitchAt({ x: 400, y: 0 })).toBe('ATS-2')
  })

  it('throws both legs together, and back', () => {
    const name = store().addTransferSwitchAt({ x: 0, y: 0 })
    const closed = () =>
      Object.fromEntries(
        store()
          .nodes.filter((n) => n.data.params.transfer === name)
          .map((n) => [String(n.data.params.name).slice(-1), n.data.params.closed]),
      )
    store().throwTransferSwitch(name)
    expect(closed()).toEqual({ N: false, E: true })
    store().throwTransferSwitch(name)
    expect(closed()).toEqual({ N: true, E: false })
  })
})

describe('sheet and underlay in the document', () => {
  beforeEach(() => store().clearAll())

  it('are left out of a document that has neither', () => {
    const doc = toCircuitJSON(store())
    expect('sheet' in doc).toBe(false)
    expect('underlay' in doc).toBe(false)
    expect(doc.version).toBe(SCHEMA_VERSION)
  })

  it('survive a save and a load', () => {
    store().setUnderlay({ id: 'u1', name: 'plans.pdf p.56', x: 0, y: 0, width: 900, height: 340, opacity: 0.3, visible: true })
    store().setSheet({
      paper: 'ARCH D (24 × 36 in)', firm: 'ASU', firmAddress: '', project: 'WFHS', projectAddress: '', projectNo: '',
      sheetTitle: 'ONE-LINE', sheetNo: 'E-600', issue: 'CURRENT BUILD', date: '', scale: '', drawn: '', checked: '', approved: '',
      revisions: [{ no: '1', description: 'Survey', date: '2026-12-08' }], notes: 'A\nB', scheduleBus: null, zones: true,
    })
    const doc = JSON.parse(JSON.stringify(toCircuitJSON(store())))
    store().clearAll()
    expect(store().sheet).toBeNull()
    store().loadCircuit(migrateCircuit(doc).circuit)
    expect(store().sheet?.sheetNo).toBe('E-600')
    expect(store().sheet?.revisions).toHaveLength(1)
    expect(store().underlay?.name).toBe('plans.pdf p.56')
  })

  it('opens a version-3 document unchanged but for the version', () => {
    const { circuit, warning } = migrateCircuit({ version: 3, name: 'old', nodes: [], edges: [], busNames: {}, loadShapes: {}, study: { title: 't', sheet: true } })
    expect(warning).toBeUndefined()
    expect(circuit.version).toBe(4)
    expect(circuit.study?.sheet).toBe(true)
    expect(circuit.sheet).toBeUndefined()
  })
})
