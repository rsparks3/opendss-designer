// What a keynote says about a conductor, as numbers a line can carry.
//
// A one-line gives its feeders as notes: "(2) SETS (4) #350, (1) #1 GROUND
// IN 3" CONDUIT". From that come the phase conductor's size and how many
// run in parallel, and from the size an ampacity and an impedance:
//
//   * ampacity: NEC Table 310.16, copper, 75 °C column;
//   * impedance: NEC Chapter 9, Table 9, copper in steel conduit, ohms to
//     neutral per 1000 ft at 75 °C.
//
// These are the values a designer would start from, not a substitute for
// the installation's own (aluminium, a different conduit, derating for
// fill or ambient): the conductor's note is kept on the line so the
// assumption can be seen and changed.

export interface Conductor {
  /** "4", "4/0", "350" (kcmil from 250 up). */
  size: string
  /** Parallel sets. */
  sets: number
  /** Amps for all sets together. */
  ampacity: number
  /** Ohms per 1000 ft, positive sequence, for all sets together. */
  r1: number
  x1: number
}

/** size: [ampacity at 75 °C, R, X] */
const COPPER: Record<string, [number, number, number]> = {
  '14': [20, 3.1, 0.073],
  '12': [25, 2.0, 0.068],
  '10': [35, 1.2, 0.063],
  '8': [50, 0.78, 0.065],
  '6': [65, 0.49, 0.064],
  '4': [85, 0.31, 0.06],
  '3': [100, 0.25, 0.059],
  '2': [115, 0.2, 0.057],
  '1': [130, 0.16, 0.057],
  '1/0': [150, 0.12, 0.055],
  '2/0': [175, 0.1, 0.054],
  '3/0': [200, 0.079, 0.052],
  '4/0': [230, 0.063, 0.051],
  '250': [255, 0.054, 0.052],
  '300': [285, 0.045, 0.051],
  '350': [310, 0.039, 0.05],
  '400': [335, 0.035, 0.049],
  '500': [380, 0.029, 0.048],
  '600': [420, 0.025, 0.048],
  '750': [475, 0.021, 0.048],
  '1000': [545, 0.018, 0.046],
}

export const CONDUCTOR_SIZES = Object.keys(COPPER)

/** The phase conductors a note describes; null when it names no size this
 *  table has. The first size in the note is the phase conductor's: the
 *  ground comes after it. */
export function parseConductor(note: string): Conductor | null {
  const text = note.toUpperCase().replace(/[—–]/g, '-')
  const sets = Number(/\((\d+)\)\s*SETS?\b/.exec(text)?.[1] ?? /(\d+)\s*SETS?\b/.exec(text)?.[1] ?? 1) || 1
  const m = /#\s*(\d{1,4}(?:\s*\/\s*0)?)/.exec(text) ?? /\b(\d{3,4})\s*(?:KCMIL|MCM)\b/.exec(text)
  if (!m) return null
  // A size mark with no size after it, ahead of the one found ("#/0" for a
  // "#1/0" the reading lost a digit of): the phase conductor's size is not
  // legible, and the ground's must not be taken for it.
  const hash = text.indexOf('#')
  if (hash >= 0 && hash < m.index) return null
  const size = m[1].replace(/\s+/g, '')
  const row = COPPER[size]
  if (!row) return null
  const [amps, r, x] = row
  const round = (v: number) => Number(v.toPrecision(4))
  return { size, sets, ampacity: amps * sets, r1: round(r / sets), x1: round(x / sets) }
}

/** "2 × 350 kcmil", "#4/0". */
export function conductorLabel(c: Conductor): string {
  const one = Number(c.size) >= 250 ? `${c.size} kcmil` : `#${c.size}`
  return c.sets > 1 ? `${c.sets} × ${one}` : one
}

/** The numbered notes among lines of text: "3. (4) #1/0, (1) #6 GROUND IN
 *  2" CONDUIT." keyed by their number. Only notes that describe a
 *  conductor: a sheet has other numbered lists. */
export function readKeynotes(lines: string[]): Map<number, string> {
  const out = new Map<number, string>()
  for (const raw of lines) {
    const m = /^\s*(\d{1,2})\s*[.)]\s+(.{5,})$/.exec(raw.trim())
    if (!m) continue
    const text = m[2].trim()
    if (!/#|GROUND|CONDUIT|KCMIL|MCM/i.test(text)) continue
    const n = Number(m[1])
    if (n >= 1 && n <= 99 && !out.has(n)) out.set(n, text)
  }
  return out
}
