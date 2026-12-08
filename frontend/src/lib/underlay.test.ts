import { describe, expect, it } from 'vitest'
import { dragUnderlay } from './underlay'
import type { UnderlayJSON } from '../types/circuit'

const u: UnderlayJSON = { id: 'u', name: 'p', x: 100, y: 50, width: 800, height: 400, opacity: 0.3, visible: true }

describe('dragUnderlay', () => {
  it('moves without resizing', () => {
    expect(dragUnderlay(u, 'move', 30, -20)).toMatchObject({ x: 130, y: 30, width: 800, height: 400 })
  })
  it('resizes from a corner about the opposite one, keeping the sheet\'s shape', () => {
    const se = dragUnderlay(u, 'se', 200, 0)
    expect(se).toMatchObject({ x: 100, y: 50, width: 1000, height: 500 })
    const nw = dragUnderlay(u, 'nw', 200, 0)
    expect(nw).toMatchObject({ width: 600, height: 300 })
    // The far corner has not moved.
    expect([nw.x + nw.width, nw.y + nw.height]).toEqual([900, 450])
    const ne = dragUnderlay(u, 'ne', 0, -100)
    expect(ne).toMatchObject({ x: 100, width: 1000, height: 500 })
    expect(ne.y + ne.height).toBe(450)
  })
  it('does not shrink to nothing', () => {
    const tiny = dragUnderlay(u, 'se', -5000, -5000)
    expect(tiny.width).toBe(80)
    expect(tiny.height).toBe(40)
  })
})
