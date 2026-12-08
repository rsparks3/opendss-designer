// A small one-line painted into a bitmap, for tests: a main bus fed from
// above, three feeders off it (a breaker and an arrowhead each), and a
// transformer on the third feeding a panel bus. Drawn the way a drafter
// would, with nothing here that the detector could not see on a scan.

import type { Bitmap } from './detect'

export const SYNTH_DPI = 100

export interface Painter {
  bm: Bitmap
  h: (x0: number, x1: number, y: number, t?: number) => void
  v: (x: number, y0: number, y1: number, t?: number) => void
  arc: (cx: number, cy: number, r: number, from: number, to: number) => void
  arrow: (x: number, y: number, len?: number) => void
  dot: (x: number, y: number, r?: number) => void
}

export function painter(w: number, h: number): Painter {
  const ink = new Uint8Array(w * h)
  const set = (x: number, y: number) => {
    const px = Math.round(x)
    const py = Math.round(y)
    if (px >= 0 && py >= 0 && px < w && py < h) ink[py * w + px] = 1
  }
  const blot = (x: number, y: number, t = 2) => {
    for (let dy = 0; dy < t; dy++) for (let dx = 0; dx < t; dx++) set(x + dx - t / 2, y + dy - t / 2)
  }
  return {
    bm: { w, h, ink },
    h: (x0, x1, y, t = 2) => {
      for (let x = x0; x <= x1; x++) for (let k = 0; k < t; k++) set(x, y + k - Math.floor(t / 2))
    },
    v: (x, y0, y1, t = 2) => {
      for (let y = y0; y <= y1; y++) for (let k = 0; k < t; k++) set(x + k - Math.floor(t / 2), y)
    },
    arc: (cx, cy, r, from, to) => {
      for (let a = from; a <= to; a += 0.01) blot(cx + Math.cos(a) * r, cy + Math.sin(a) * r)
    },
    arrow: (x, y, len = 18) => {
      // Tip at (x, y), widening upward.
      for (let k = 0; k <= len; k++) {
        const half = Math.round((k / len) * 5)
        for (let dx = -half; dx <= half; dx++) set(x + dx, y - k)
      }
    },
    dot: (x, y, r = 4) => {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) set(x + dx, y + dy)
    },
  }
}

/** A breaker in a vertical conductor: a gap bridged by an arc bulging right. */
export function breaker(p: Painter, x: number, y0: number, y1: number) {
  const r = (y1 - y0) / 2
  p.arc(x, (y0 + y1) / 2, r, -Math.PI / 2, Math.PI / 2)
}

/** A transformer: a winding (two cups) on each conductor end. */
export function transformer(p: Painter, x: number, y0: number, y1: number) {
  for (const side of [-1, 1]) {
    p.arc(x + side * 9, y0, 9, 0, Math.PI)
    p.arc(x + side * 9, y1, 9, Math.PI, Math.PI * 2)
  }
}

export interface Synthetic {
  bm: Bitmap
  /** Where things were drawn, for a test to look for them. */
  mainBus: { x0: number; x1: number; y: number }
  panelBus: { x0: number; x1: number; y: number }
  feeders: number[]
}

export function syntheticOneLine(): Synthetic {
  const p = painter(700, 520)
  // Supply down to the main bus, through a main breaker.
  p.v(350, 30, 70)
  breaker(p, 350, 70, 100)
  p.v(350, 100, 140)
  p.h(100, 600, 140, 4)
  p.dot(350, 140)
  const feeders = [160, 260]
  for (const x of feeders) {
    p.dot(x, 140)
    p.v(x, 140, 180)
    breaker(p, x, 180, 210)
    p.v(x, 210, 290)
    p.arrow(x, 290)
  }
  // Third feeder: breaker, transformer, then a panel bus with two feeders.
  const x = 480
  p.dot(x, 140)
  p.v(x, 140, 180)
  breaker(p, x, 180, 210)
  p.v(x, 210, 250)
  transformer(p, x, 250, 340)
  p.v(x, 340, 380)
  p.h(400, 560, 380, 2)
  for (const fx of [430, 530]) {
    p.dot(fx, 380)
    p.v(fx, 380, 410)
    breaker(p, fx, 410, 440)
    p.v(fx, 440, 490)
    p.arrow(fx, 490)
  }
  return { bm: p.bm, mainBus: { x0: 100, x1: 600, y: 140 }, panelBus: { x0: 400, x1: 560, y: 380 }, feeders }
}
