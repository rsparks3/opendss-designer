// The pixels of a scan laid behind the drawing.
//
// A project records *where* its underlay sits (UnderlayJSON); the image
// itself stays in this browser's IndexedDB, keyed by the underlay's id. A
// sheet is megabytes, the document goes to the server whole on every solve,
// and a tracing aid is not part of the circuit. The cost is that a project
// opened on another machine has the placement and no picture, which the
// canvas says, with a way to attach the page again.

import { openDb, request } from './localStore'
import type { UnderlayJSON } from '../types/circuit'

const STORE = 'underlays'

async function store<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await request(fn(db.transaction([STORE], mode).objectStore(STORE)))
  } finally {
    db.close()
  }
}

export async function saveUnderlayImage(id: string, image: Blob): Promise<void> {
  await store('readwrite', (s) => s.put(image, id))
}

export async function loadUnderlayImage(id: string): Promise<Blob | null> {
  try {
    const v = await store<unknown>('readonly', (s) => s.get(id))
    return v instanceof Blob ? v : null
  } catch {
    return null
  }
}

export async function deleteUnderlayImage(id: string): Promise<void> {
  try {
    await store('readwrite', (s) => s.delete(id))
  } catch {
    // Nothing to remove, or no IndexedDB: either way it is gone.
  }
}

export const newUnderlayId = (): string => `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

/** A canvas as a PNG. */
export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the page image'))), 'image/png'),
  )
}

/** The smallest a scan can be dragged down to, in drawing units. */
const MIN_SIZE = 80

export type Grip = 'move' | 'nw' | 'ne' | 'sw' | 'se'

/** Where a drag of `grip` by (dx, dy) drawing units leaves the scan. A
 *  corner resizes about the opposite corner and keeps the sheet's shape: a
 *  scan stretched one way no longer matches anything. */
export function dragUnderlay(u: UnderlayJSON, grip: Grip, dx: number, dy: number): UnderlayJSON {
  if (grip === 'move') return { ...u, x: Math.round(u.x + dx), y: Math.round(u.y + dy) }
  const right = grip === 'ne' || grip === 'se'
  const bottom = grip === 'sw' || grip === 'se'
  const aspect = u.width / u.height
  // The larger pull of the two axes sets the size.
  const byX = u.width + (right ? dx : -dx)
  const byY = (u.height + (bottom ? dy : -dy)) * aspect
  const width = Math.max(MIN_SIZE, Math.round(Math.abs(byX - u.width) >= Math.abs(byY - u.width) ? byX : byY))
  const height = Math.round(width / aspect)
  return {
    ...u,
    width,
    height,
    x: right ? u.x : u.x + u.width - width,
    y: bottom ? u.y : u.y + u.height - height,
  }
}

