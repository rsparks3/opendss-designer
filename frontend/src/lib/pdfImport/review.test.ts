import { describe, expect, it } from 'vitest'
import { detect } from './detect'
import { dssName, keynoteList, keynotes, readAmps, readKva, readKw, readVolts, reviewItems, sheetNotes, summarize, tidy, type TextLine } from './review'
import { SYNTH_DPI, syntheticOneLine } from './synthetic'

const line = (text: string, x0: number, y0: number, x1: number, y1: number, vertical = false): TextLine => ({
  text,
  conf: 90,
  box: { x0, y0, x1, y1 },
  vertical,
})

describe('reading ratings out of lettering', () => {
  it('reads kVA, with a half', () => {
    expect(readKva('T-2DC 225 kVA')).toBe(225)
    expect(readKva('T-SL 112½ KVA')).toBe(112.5)
    expect(readKva('PANEL-2DHDP')).toBeUndefined()
  })
  it('reads a voltage pair and a single voltage, in kV', () => {
    expect(readVolts('480-208Y/120')).toEqual([0.48, 0.208])
    expect(readVolts('EMERGENCY GENERATOR 480/277V 150 kW')).toEqual([0.48])
    expect(readVolts('MAIN SWITCH')).toEqual([])
  })
  it('reads amps and kW', () => {
    expect(readAmps('FSS 70A')).toBe(70)
    expect(readAmps('ATS-LS 150 A')).toBe(150)
    expect(readKw('480/277V 150 kW')).toBe(150)
  })
  it('tidies what OCR leaves at the ends and makes a legal element name', () => {
    expect(tidy('  PANEL—2DM1 | ')).toBe('PANEL-2DM1')
    expect(dssName('DIMMER PACKS')).toBe('DIMMER-PACKS')
    expect(dssName('T.1 = x')).toBe('T-1-x')
  })
})

describe('reviewItems', () => {
  const s = syntheticOneLine()
  const draft = detect(s.bm, { dpi: SYNTH_DPI })
  const lines: TextLine[] = [
    line('PANEL-A', 420, 362, 500, 374),
    line('T-1 75 kVA', 440, 285, 520, 297),
    line('480-208Y/120', 440, 300, 520, 312),
    line('PANEL-L1', 152, 296, 168, 370, true),
  ]
  const items = reviewItems(draft, lines)

  it('names a bus from the text over it, and the unnamed long one MSB', () => {
    const buses = items.filter((i) => i.kind === 'bus').map((i) => i.name)
    expect(buses.sort()).toEqual(['MSB', 'PANEL-A'])
  })

  it('reads a transformer from the lettering in its gap', () => {
    const t = items.find((i) => i.kind === 'transformer')!
    expect(t.name).toBe('T-1')
    expect(t.kva).toBe(75)
    expect([t.kv, t.kv2]).toEqual([0.48, 0.208])
  })

  it('parts a name from a rating the reading ran together', () => {
    const glued = reviewItems(draft, [line('T-A75 kVA', 440, 285, 520, 297)]).find((i) => i.kind === 'transformer')!
    expect(glued.name).toBe('T-A')
    expect(glued.kva).toBe(75)
  })

  it('names a feeder from the text running down from its arrowhead', () => {
    const feeders = items.filter((i) => i.kind === 'feeder')
    expect(feeders.map((f) => f.name)).toContain('PANEL-L1')
    // The rest are named, uniquely, for someone to correct.
    expect(new Set(feeders.map((f) => f.name)).size).toBe(feeders.length)
  })

  it('names breakers by their bus and place along it', () => {
    const names = items.filter((i) => i.kind === 'breaker').map((i) => i.name)
    expect(names).toEqual(expect.arrayContaining(['MSB-1', 'MSB-2', 'MSB-3', 'A-1', 'A-2', 'MSB-MAIN']))
    expect(new Set(names).size).toBe(names.length)
  })

  it('summarises what it read', () => {
    expect(summarize(items)).toBe('2 buses, 6 breakers, 1 transformers, 4 feeders')
  })
})

describe('the sheet\'s numbered notes', () => {
  // As a scan of a real sheet reads: the note texts well, their small
  // numbers mostly not at all.
  const at = (i: number) => 100 + i * 66
  const notes: TextLine[] = [
    line('ONE-LINE NOTES:', 500, 20, 800, 60),
    line('(4) #4, (1) #8 GROUND IN 1-1/4" CONDUIT.', 594, at(0), 1100, at(0) + 24),
    line('(4) #4/0, (1) $4 GROUND IN 2-1/2" CONDUIT.', 594, at(1), 1100, at(1) + 24),
    line('(4) #/0, (1) #6 GROUND IN 2" CONDUIT,', 594, at(2), 1100, at(2) + 24),
    ...[3, 4, 5, 6, 7, 8].map((i) => line(`(4) #${i + 1}, (1) #6 GROUND IN 2" CONDUIT.`, 594, at(i), 1100, at(i) + 24)),
    line('10.', 520, at(9), 545, at(9) + 24),
    line('(2) SETS (4) #250, (1) #2 GROUND IN 2-1/2" CONDUIT.', 595, at(9), 1200, at(9) + 24),
    line('PROVIDE HARMONIC MITIGATING TRANSFORMER WITH ZERO DEGREE PHASE SHIFT.', 595, at(10), 1500, at(10) + 24),
    line('13.', 520, at(12), 545, at(12) + 24),
    line('. (4) #500, (1) #3 GROUND IN 3-1/2" CONDUIT.', 546, at(12), 1200, at(12) + 24),
    line('T-1 75 kVA', 100, 300, 200, 320),
  ]

  it('numbers each note by its place in the list, from the numbers that were read', () => {
    const all = sheetNotes(notes)
    expect([...all.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13])
    expect(all.get(1)).toBe('(4) #4, (1) #8 GROUND IN 1-1/4" CONDUIT.')
    // A "$" read for a "#" is put right.
    expect(all.get(2)).toBe('(4) #4/0, (1) #4 GROUND IN 2-1/2" CONDUIT.')
    expect(all.get(13)).toBe('(4) #500, (1) #3 GROUND IN 3-1/2" CONDUIT.')
  })

  it('counts from 1 at the top when no number was read', () => {
    const bare = notes.filter((l) => !/^\d+\.$/.test(l.text))
    expect([...sheetNotes(bare).keys()].slice(0, 3)).toEqual([1, 2, 3])
  })

  it('keeps the conductor notes apart from the rest', () => {
    expect(keynotes(notes).has(11)).toBe(false)
    expect(keynotes(notes).has(10)).toBe(true)
  })

  it('lists them for the drawing sheet with a missing number keeping its place', () => {
    const list = keynoteList(new Map([[1, 'A'], [3, 'C']])).split('\n')
    expect(list).toEqual(['A', '(not read from the sheet)', 'C'])
    expect(keynoteList(new Map())).toBe('')
  })

  it('gives a tagged conductor its note', () => {
    const s = syntheticOneLine()
    const draft = { ...detect(s.bm, { dpi: SYNTH_DPI }) }
    draft.tags = [{ id: 'k1', x: 160, y: 250, net: draft.terminals.find((t) => Math.abs(t.x - 160) < 4)!.net, box: { x0: 100, y0: 240, x1: 125, y1: 262 } }]
    const items = reviewItems(draft, [...notes, { text: '2', conf: 90, box: draft.tags[0].box, vertical: false, tag: 'k1' }])
    const row = items.find((i) => i.kind === 'conductor')!
    expect(row.name).toBe('2')
    expect(row.spec).toBe('(4) #4/0, (1) #4 GROUND IN 2-1/2" CONDUIT.')
  })
})
