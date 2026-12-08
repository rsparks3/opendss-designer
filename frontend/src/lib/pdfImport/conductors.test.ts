import { describe, expect, it } from 'vitest'
import { conductorLabel, parseConductor, readKeynotes } from './conductors'

describe('parseConductor', () => {
  it('reads the phase conductor, not the ground after it', () => {
    const c = parseConductor('(4) #4, (1) #8 GROUND IN 1-1/4" CONDUIT.')!
    expect([c.size, c.sets, c.ampacity]).toEqual(['4', 1, 85])
    expect([c.r1, c.x1]).toEqual([0.31, 0.06])
  })
  it('reads aught sizes and kcmil', () => {
    expect(parseConductor('(4) #4/0, (1) #4 GROUND IN 2-1/2" CONDUIT.')!.ampacity).toBe(230)
    expect(parseConductor('(4) #1 / 0, (1) #6 GROUND')!.size).toBe('1/0')
    expect(parseConductor('(4) #500, (1) #3 GROUND IN 3-1/2" CONDUIT.')!.ampacity).toBe(380)
    expect(parseConductor('4-500 KCMIL')!.size).toBe('500')
  })
  it('multiplies by parallel sets, and divides the impedance', () => {
    const c = parseConductor('(2) SETS (4) #350, (1) #1 GROUND IN 3" CONDUIT.')!
    expect([c.sets, c.ampacity, c.r1, c.x1]).toEqual([2, 620, 0.0195, 0.025])
    expect(conductorLabel(c)).toBe('2 × 350 kcmil')
    expect(conductorLabel(parseConductor('(4) #4/0')!)).toBe('#4/0')
  })
  it('is nothing for a note that sizes no conductor', () => {
    expect(parseConductor('PROVIDE HARMONIC MITIGATING TRANSFORMER WITH ZERO DEGREE PHASE SHIFT.')).toBeNull()
    expect(parseConductor('(4) #7, (1) #9')).toBeNull()
    // The ground's size is not the phase conductor's.
    expect(parseConductor('(4) #/0, (1) #6 GROUND IN 2" CONDUIT')).toBeNull()
  })
})

describe('readKeynotes', () => {
  it('keeps the numbered notes that describe conductors', () => {
    const notes = readKeynotes([
      'ONE-LINE NOTES:',
      '1. (4) #4, (1) #8 GROUND IN 1-1/4" CONDUIT.',
      '2) (4) #4/0, (1) #4 GROUND IN 2-1/2" CONDUIT.',
      '11. PROVIDE HARMONIC MITIGATING TRANSFORMER WITH ZERO DEGREE PHASE SHIFT.',
      '480-208Y/120',
      '13. (4) #500, (1) #3 GROUND IN 3-1/2" CONDUIT.',
    ])
    expect([...notes.keys()]).toEqual([1, 2, 13])
    expect(notes.get(2)).toBe('(4) #4/0, (1) #4 GROUND IN 2-1/2" CONDUIT.')
  })
})
