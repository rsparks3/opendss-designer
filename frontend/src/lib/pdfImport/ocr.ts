// The lettering on a scanned drawing, read in the browser.
//
// Tesseract, compiled to WebAssembly, with its worker, core and English
// data served from this origin (see the vendor-assets plugin): no network
// and nothing uploaded. Two things make drafting lettering legible to it:
//
//   * the conductors are painted out first, so a panel name sitting on a
//     bus is not read as struck through;
//   * text running up the sheet (the panel name under every feeder arrow)
//     is cut out, turned upright and read as a single line each, which is
//     far more reliable than asking for sideways text across a whole sheet.

import { createWorker, PSM, type Worker } from 'tesseract.js'
import type { Bitmap, Box, Draft } from './detect'
import type { TextLine } from './review'

const base = () => `${import.meta.env.BASE_URL}vendor/ocr/`

async function startWorker(): Promise<Worker> {
  return createWorker('eng', 1, {
    workerPath: `${base()}worker.min.js`,
    corePath: `${base()}core`,
    langPath: `${base()}lang`,
    gzip: true,
    // A blob worker is a script from nowhere as far as the content security
    // policy is concerned; this one is a file of ours.
    workerBlobURL: false,
  })
}

/** Black on white, with every conductor painted out. */
function lettering(bm: Bitmap, draft: Draft): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = bm.w
  canvas.height = bm.h
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(bm.w, bm.h)
  const px = new Uint32Array(img.data.buffer)
  for (let i = 0; i < px.length; i++) px[i] = bm.ink[i] ? 0xff000000 : 0xffffffff
  ctx.putImageData(img, 0, 0)
  ctx.fillStyle = '#ffffff'
  for (const s of draft.segs) {
    const t = s.t / 2 + 3
    if (s.o === 'h') ctx.fillRect(s.a, s.c - t, s.b - s.a + 1, 2 * t)
    else ctx.fillRect(s.c - t, s.a, 2 * t, s.b - s.a + 1)
  }
  return canvas
}

/** A region cut out and turned a quarter turn clockwise, so lettering that
 *  runs up the sheet reads left to right. */
function turned(src: HTMLCanvasElement, b: Box): HTMLCanvasElement {
  const w = Math.max(1, Math.round(b.x1 - b.x0))
  const h = Math.max(1, Math.round(b.y1 - b.y0))
  const out = document.createElement('canvas')
  // A margin: the engine reads text hard against an edge badly.
  const pad = 12
  out.width = h + pad * 2
  out.height = w + pad * 2
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.translate(pad + h, pad)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(src, b.x0, b.y0, w, h, 0, 0, w, h)
  return out
}

/** The middle of a box, three times the size, clear of its outline. */
function inside(src: HTMLCanvasElement, b: Box): HTMLCanvasElement {
  const w = b.x1 - b.x0
  const h = b.y1 - b.y0
  const x = b.x0 + w * 0.2
  const y = b.y0 + h * 0.2
  const cw = w * 0.6
  const ch = h * 0.6
  const k = 4
  const pad = 16
  const out = document.createElement('canvas')
  out.width = Math.round(cw * k) + pad * 2
  out.height = Math.round(ch * k) + pad * 2
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(src, x, y, cw, ch, pad, pad, cw * k, ch * k)
  return out
}

export interface OcrProgress {
  (done: number, total: number): void
}

export async function readText(bm: Bitmap, draft: Draft, onProgress?: OcrProgress): Promise<TextLine[]> {
  const dpi = draft.dpi
  const sheet = lettering(bm, draft)
  const feeders = draft.terminals.filter((t) => t.kind === 'feeder' && t.dir === 'down')
  const total = 1 + feeders.length + draft.tags.length
  const worker = await startWorker()
  const out: TextLine[] = []
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: String(dpi) })
    const page = await worker.recognize(sheet, {}, { blocks: true })
    for (const block of page.data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          out.push({ text: line.text.trim(), conf: line.confidence, box: line.bbox, vertical: false })
        }
      }
    }
    onProgress?.(1, total)

    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_LINE,
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/. ',
    })
    let done = 1
    for (const t of feeders) {
      // From just under the arrowhead, as far down as a panel name runs.
      const box: Box = {
        x0: Math.max(0, t.x - 0.1 * dpi),
        x1: Math.min(bm.w, t.x + 0.1 * dpi),
        y0: Math.min(bm.h - 1, t.y + 0.03 * dpi),
        y1: Math.min(bm.h, t.y + 1.6 * dpi),
      }
      const strip = inked(bm, box)
      if (strip) {
        const r = await worker.recognize(turned(sheet, strip))
        const text = r.data.text.trim()
        if (text) out.push({ text, conf: r.data.confidence, box: strip, vertical: true })
      }
      onProgress?.(++done, total)
    }

    // The number in each keynote hexagon: the inside of it, enlarged.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_WORD, tessedit_char_whitelist: '0123456789' })
    for (const t of draft.tags) {
      const r = await worker.recognize(inside(sheet, t.box))
      const text = r.data.text.trim()
      if (text) out.push({ text, conf: r.data.confidence, box: t.box, vertical: false, tag: t.id })
      onProgress?.(++done, total)
    }
  } finally {
    await worker.terminate()
  }
  return out
}

/** The part of a strip below an arrowhead that has lettering in it: from
 *  the first ink to the first clear stretch after it. */
function inked(bm: Bitmap, b: Box): Box | null {
  const x0 = Math.round(b.x0)
  const x1 = Math.round(b.x1)
  const rowHasInk = (y: number): boolean => {
    for (let x = x0; x < x1; x++) if (bm.ink[y * bm.w + x]) return true
    return false
  }
  let top = -1
  let bottom = -1
  let clear = 0
  const gap = Math.max(6, Math.round((b.x1 - b.x0) * 0.6))
  for (let y = Math.round(b.y0); y < Math.round(b.y1); y++) {
    if (rowHasInk(y)) {
      if (top < 0) top = y
      bottom = y
      clear = 0
    } else if (top >= 0 && ++clear > gap) break
  }
  if (top < 0 || bottom - top < 8) return null
  return { x0: b.x0, x1: b.x1, y0: Math.max(0, top - 2), y1: bottom + 2 }
}
