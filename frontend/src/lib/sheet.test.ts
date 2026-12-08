import { describe, expect, it } from 'vitest'
import { defaultSheet, paperPoints, PAPER_SIZES, scheduleFor, sheetFileName, sheetSvg, textWidth, unwrapSvg, wrapText } from './sheet'
import type { CircuitJSON, SheetJSON } from '../types/circuit'

const diagram =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="300" viewBox="-40 -20 800 300">' +
  '<rect x="-40" y="-20" width="800" height="300" fill="#ffffff"/><path d="M0 0 L700 0" stroke="#000"/></svg>'

const sheet = (patch: Partial<SheetJSON> = {}): SheetJSON => ({
  ...defaultSheet({ title: 'William Fleming High School', caseName: '124-40A', engineer: 'RS', company: 'ASU LEAPS', description: '' }, 'wfhs'),
  ...patch,
})
const draw = (patch: Partial<SheetJSON> = {}, extra: Partial<Parameters<typeof sheetSvg>[0]> = {}) =>
  sheetSvg({ diagram, sheet: sheet(patch), today: '2026-12-08', software: 'OpenDSS Designer 0.9.0', ...extra })

describe('defaultSheet', () => {
  it('starts from what the project already says and leaves the rest blank', () => {
    const s = sheet()
    expect(s.firm).toBe('ASU LEAPS')
    expect(s.project).toBe('William Fleming High School')
    expect(s.projectNo).toBe('124-40A')
    expect(s.drawn).toBe('RS')
    expect(s.checked).toBe('')
    expect(s.issue).toMatch(/NOT FOR CONSTRUCTION/)
    expect(defaultSheet(null, 'feeder-7').project).toBe('feeder-7')
  })
})

describe('text measures', () => {
  it('wraps to a width and keeps paragraphs', () => {
    const lines = wrapText('WILLIAM FLEMING HIGH SCHOOL', 100, 12, true)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.every((l) => textWidth(l, 12, true) <= 100 || !l.includes(' '))).toBe(true)
    expect(wrapText('one\ntwo', 500, 10)).toEqual(['one', 'two'])
  })
})

describe('unwrapSvg', () => {
  it('reads the view box and takes the wrapper off', () => {
    const d = unwrapSvg(diagram)
    expect([d.minX, d.minY, d.w, d.h]).toEqual([-40, -20, 800, 300])
    expect(d.inner.startsWith('<rect')).toBe(true)
    expect(d.inner).not.toContain('</svg>')
  })
  it('refuses something that is not a drawing', () => {
    expect(() => unwrapSvg('hello')).toThrow()
  })
})

describe('sheetSvg', () => {
  it('is the paper’s true size in points', () => {
    for (const paper of Object.keys(PAPER_SIZES)) {
      const { svg, layout } = draw({ paper })
      const { w, h } = paperPoints(paper)
      expect([layout.w, layout.h]).toEqual([w, h])
      expect(svg).toContain(`width="${w}" height="${h}"`)
    }
    expect(paperPoints('ARCH D (24 × 36 in)')).toEqual({ w: 2592, h: 1728 })
    expect(paperPoints('no such paper')).toEqual({ w: 2592, h: 1728 })
  })

  it('keeps the drawing inside its area, clear of the title block, at every size', () => {
    for (const paper of Object.keys(PAPER_SIZES)) {
      const { layout: l } = draw({ paper, notes: 'ONE\nTWO\nTHREE' })
      expect(l.drawing.x).toBeGreaterThanOrEqual(l.area.x)
      expect(l.drawing.y).toBeGreaterThanOrEqual(l.area.y)
      expect(l.drawing.x + l.drawing.w).toBeLessThanOrEqual(l.area.x + l.area.w)
      expect(l.drawing.y + l.drawing.h).toBeLessThanOrEqual(l.area.y + l.area.h)
      expect(l.area.x + l.area.w).toBeLessThanOrEqual(l.block.x)
      // In proportion.
      expect(l.drawing.w / l.drawing.h).toBeCloseTo(800 / 300, 3)
    }
  })

  it('never draws larger than life', () => {
    expect(draw({ paper: 'ARCH E1 (30 × 42 in)' }).layout.drawing.scale).toBe(1)
    // A big drawing is shrunk to fit a small sheet.
    const big = diagram.replace(/800/g, '4000').replace(/300/g, '1500')
    expect(draw({ paper: 'ANSI B (11 × 17 in)' }, { diagram: big }).layout.drawing.scale).toBeLessThan(0.3)
  })

  it('prints what was typed, and nothing that was not', () => {
    const { svg } = draw({ sheetNo: 'E-600', drawn: 'NAC', revisions: [{ no: '1', description: 'AS-BUILT SURVEY', date: '2026-11-02' }] })
    for (const s of ['ASU LEAPS', 'E-600', 'NAC', 'AS-BUILT SURVEY', '2026-12-08', 'Sheet Information', 'Revisions', 'OpenDSS Designer 0.9.0']) {
      expect(svg, s).toContain(s)
    }
    expect(svg).toContain('CURRENT BUILD — NOT FOR')
    expect(svg.toLowerCase()).not.toContain('seal')
    expect(svg.toLowerCase()).not.toContain('engineer')
  })

  it('uses the sheet’s own date when it has one', () => {
    const { svg } = draw({ date: 'MAY 15, 2007' })
    expect(svg).toContain('MAY 15, 2007')
    expect(svg).not.toContain('2026-12-08')
  })

  it('escapes what is typed', () => {
    const { svg } = draw({ project: 'R&D <Lab>' })
    expect(svg).toContain('R&amp;D')
    expect(svg).toContain('&lt;LAB&gt;')
  })

  it('numbers the notes and tabulates a schedule', () => {
    const { svg } = draw(
      { notes: '(4) #4, (1) #8 GROUND IN 1-1/4" CONDUIT.\n2. (4) #4/0, (1) #4 GROUND.' },
      { schedule: { bus: 'msb', kv: 0.48, rows: [{ no: 1, device: 'MSB-1', kind: 'Breaker', amps: 1600, serves: '2DHDP' }, { no: 2, device: 'MSB-2', kind: 'Breaker', amps: null, serves: '' }] } },
    )
    expect(svg).toContain('NOTES:')
    expect(svg).toContain('>1.<')
    expect(svg).toContain('>2.<')
    // A number the user typed is not printed twice.
    expect(svg).toContain('>(4) #4/0, (1) #4 GROUND.<')
    expect(svg).toContain('MSB SCHEDULE')
    expect(svg).toContain('480/277 VOLT, 3-PHASE')
    expect(svg).toContain('>1600<')
    expect(svg).toContain('>SPACE<')
  })

  it('leaves the zone marks off when asked', () => {
    expect(draw({ zones: true }).svg).toContain('>A</text>')
    expect(draw({ zones: false }).svg).not.toContain('>A</text>')
  })

  it('draws a logo when there is one', () => {
    expect(draw({ logo: 'data:image/png;base64,AAAA' }).svg).toContain('<image')
    expect(draw().svg).not.toContain('<image')
  })
})

describe('scheduleFor', () => {
  const node = (id: string, type: string, params: Record<string, unknown>, x = 0) =>
    ({ id, type, position: { x, y: 0 }, params }) as CircuitJSON['nodes'][number]
  const wire = (id: string, source: string, sh: string, target: string, th: string) =>
    ({ id, type: 'wire', source, sourceHandle: sh, target, targetHandle: th, params: {} }) as CircuitJSON['edges'][number]
  const circuit = {
    nodes: [
      node('bus', 'busbar', { name: 'MSB', basekv: 0.48 }),
      node('b2', 'breaker', { name: 'CB-2', normamps: 400 }, 200),
      node('b1', 'breaker', { name: 'CB-1', normamps: 1600 }, 100),
      node('f1', 'fuse', { name: 'FSS-1', ratedcurrent: 70, normamps: 100, closed: false }, 300),
      node('t1', 'transformer', { name: 'T-1HL' }),
      node('p1', 'busbar', { name: 'PANEL-2DHDP' }),
      node('mcb', 'breaker', { name: 'MCB' }),
      node('p2', 'busbar', { name: 'PANEL-KA' }),
      node('up', 'transformer', { name: 'UTILITY-XFMR' }),
    ],
    edges: [
      wire('e1', 'bus', 'c1', 'b1', 't1'),
      wire('e2', 'b1', 't2', 'p1', 'b0'),
      wire('e3', 'bus', 'c5', 'b2', 't1'),
      wire('e4', 'b2', 't2', 't1', 't1'),
      wire('e5', 'bus', 'c9', 'f1', 't1'),
      wire('e6', 'f1', 't2', 'mcb', 't1'),
      wire('e7', 'mcb', 't2', 'p2', 'b0'),
      wire('e8', 'up', 't2', 'bus', 'b3'),
    ],
  }

  it('lists the devices on a bus left to right with what each serves', () => {
    const s = scheduleFor(circuit, 'bus')!
    expect(s.bus).toBe('MSB')
    expect(s.kv).toBe(0.48)
    expect(s.rows.map((r) => [r.no, r.device, r.amps, r.serves])).toEqual([
      [1, 'CB-1', 1600, 'PANEL-2DHDP'],
      [2, 'CB-2', 400, 'T-1HL'],
      // Past the next switch in the run, to what it feeds; and it is open.
      [3, 'FSS-1', 70, 'PANEL-KA (open)'],
    ])
  })

  it('is nothing for something that is not a bus', () => {
    expect(scheduleFor(circuit, 'b1')).toBeNull()
    expect(scheduleFor(circuit, 'nope')).toBeNull()
  })
})

describe('sheetFileName', () => {
  it('is the circuit and the sheet number', () => {
    expect(sheetFileName('WFHS one-line', 'E-600', 'pdf')).toBe('WFHS-one-line-E-600.pdf')
    expect(sheetFileName('', '', 'svg')).toBe('one-line.svg')
  })
})
