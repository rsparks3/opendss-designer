import { describe, expect, it } from 'vitest'
import { binarize, detect, findSegments } from './detect'
import { breaker, painter, SYNTH_DPI, syntheticOneLine } from './synthetic'

describe('binarize', () => {
  it('keeps dark, colourless ink and drops a coloured stamp', () => {
    const px = new Uint8Array([
      0, 0, 0, 255, // black
      255, 255, 255, 255, // paper
      230, 120, 40, 255, // an orange review stamp
      40, 90, 170, 255, // a blue logo
      100, 100, 100, 255, // grey edge of a line
    ])
    expect([...binarize(px, 5, 1).ink]).toEqual([1, 0, 0, 0, 1])
  })
})

describe('findSegments', () => {
  it('finds long straight runs and ignores lettering-sized strokes', () => {
    const p = painter(300, 200)
    p.h(20, 280, 50, 3)
    p.v(100, 50, 150)
    p.h(200, 212, 120) // a letter's bar
    p.v(240, 100, 110) // a letter's stem
    const segs = findSegments(p.bm, SYNTH_DPI)
    expect(segs.filter((s) => s.o === 'h')).toHaveLength(1)
    expect(segs.filter((s) => s.o === 'v')).toHaveLength(1)
    const bus = segs.find((s) => s.o === 'h')!
    expect(bus.a).toBe(20)
    expect(bus.b).toBe(280)
  })

  it('reads a thick line a pixel off true as one line', () => {
    const p = painter(400, 100)
    // Steps down one pixel half-way along, as a slightly skewed scan does.
    p.h(10, 200, 40, 5)
    p.h(201, 390, 41, 5)
    const hs = findSegments(p.bm, SYNTH_DPI).filter((s) => s.o === 'h')
    expect(hs).toHaveLength(1)
    expect(hs[0].b - hs[0].a).toBeGreaterThan(370)
  })
})

describe('detect', () => {
  const s = syntheticOneLine()
  const d = detect(s.bm, { dpi: SYNTH_DPI })

  it('finds both buses', () => {
    const buses = d.nets.filter((n) => n.bus).map((n) => n.bus!)
    expect(buses).toHaveLength(2)
    const main = buses.find((b) => Math.abs(b.c - s.mainBus.y) < 3)!
    expect(main.a).toBeLessThan(s.mainBus.x0 + 3)
    expect(main.b).toBeGreaterThan(s.mainBus.x1 - 3)
  })

  it('reads the gaps as six breakers and one transformer', () => {
    expect(d.devices.filter((x) => x.kind === 'breaker')).toHaveLength(6)
    expect(d.devices.filter((x) => x.kind === 'transformer')).toHaveLength(1)
  })

  it('ends four feeders at their arrowheads and finds the supply', () => {
    const feeders = d.terminals.filter((t) => t.kind === 'feeder')
    expect(feeders).toHaveLength(4)
    expect(feeders.every((t) => t.dir === 'down' && t.confidence > 0.8)).toBe(true)
    expect(d.terminals.filter((t) => t.kind === 'source')).toHaveLength(1)
  })

  it('puts each feeder breaker between the bus and its feeder', () => {
    const mainNet = d.nets.find((n) => n.bus && Math.abs(n.bus.c - s.mainBus.y) < 3)!.id
    for (const x of s.feeders) {
      const dev = d.devices.find((v) => Math.abs((v.box.x0 + v.box.x1) / 2 - x) < 4)!
      expect(dev.nets[0]).toBe(mainNet)
      const feeder = d.terminals.find((t) => t.kind === 'feeder' && Math.abs(t.x - x) < 4)!
      expect(feeder.net).toBe(dev.nets[1])
    }
  })

  it('does not make a device of two buses that happen to line up', () => {
    const p = painter(600, 200)
    p.v(100, 20, 60)
    p.h(40, 250, 60)
    p.v(60, 60, 110)
    p.arrow(60, 110)
    p.v(200, 60, 110)
    p.arrow(200, 110)
    p.v(400, 20, 60)
    p.h(330, 560, 60)
    p.v(360, 60, 110)
    p.arrow(360, 110)
    p.v(500, 60, 110)
    p.arrow(500, 110)
    expect(detect(p.bm, { dpi: SYNTH_DPI }).devices).toHaveLength(0)
  })

  it('reads a closed box with three conductors into it as a transfer switch', () => {
    const p = painter(500, 420)
    p.h(60, 440, 60, 4)
    p.v(120, 60, 100)
    breaker(p, 120, 100, 130)
    p.v(120, 130, 190) // normal, in at the top
    // The enclosure.
    p.h(90, 170, 180)
    p.h(90, 170, 250)
    p.v(90, 180, 250)
    p.v(170, 180, 250)
    p.v(120, 240, 330) // load, out at the bottom
    p.arrow(120, 330)
    p.h(160, 300, 235) // emergency, in at the side
    p.v(300, 60, 235)
    const d2 = detect(p.bm, { dpi: SYNTH_DPI })
    expect(d2.switches).toHaveLength(1)
    expect(d2.switches[0].ports.map((x) => x.side).sort()).toEqual(['bottom', 'right', 'top'])
  })

  it('finds a keynote hexagon on a leader off a conductor, and not a ground', () => {
    const p = painter(500, 400)
    p.h(60, 440, 60, 4)
    p.v(150, 60, 110)
    breaker(p, 150, 110, 140)
    p.v(150, 140, 330)
    p.arrow(150, 330)
    // Leader to the left at y = 220, then a hexagon about 0.25 in across.
    p.h(118, 150, 220)
    const hex = [[118, 220], [110, 207], [94, 207], [86, 220], [94, 233], [110, 233], [118, 220]]
    for (let i = 0; i < hex.length - 1; i++) {
      const [x0, y0] = hex[i]
      const [x1, y1] = hex[i + 1]
      for (let t = 0; t <= 1; t += 0.02) p.dot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 1)
    }
    // A stub to a ground on the other side, lower down.
    p.h(150, 175, 280)
    p.h(170, 190, 284)
    p.v(300, 60, 110)
    breaker(p, 300, 110, 140)
    p.v(300, 140, 330)
    p.arrow(300, 330)
    const d3 = detect(p.bm, { dpi: SYNTH_DPI })
    expect(d3.tags).toHaveLength(1)
    expect(Math.abs(d3.tags[0].y - 220)).toBeLessThan(3)
    expect(d3.tags[0].box.x0).toBeLessThan(90)
    // On the conductor below the breaker.
    const dev = d3.devices.find((v) => Math.abs((v.box.x0 + v.box.x1) / 2 - 150) < 4)!
    expect(d3.tags[0].net).toBe(dev.nets[1])
  })

  it('keeps the one-line and drops a small separate detail on the same sheet', () => {
    const s2 = syntheticOneLine()
    const p = { bm: s2.bm }
    const extra = painter(700, 520)
    // A little bus with one feeder, off in a corner.
    extra.h(20, 90, 480)
    extra.v(40, 440, 480)
    extra.v(60, 480, 500)
    extra.arrow(60, 510, 10)
    for (let i = 0; i < p.bm.ink.length; i++) p.bm.ink[i] |= extra.bm.ink[i]
    const d4 = detect(p.bm, { dpi: SYNTH_DPI })
    expect(d4.nets.filter((n) => n.bus)).toHaveLength(2)
  })
})
