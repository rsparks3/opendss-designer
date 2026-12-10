// Pages of a PDF as pixels, in the browser.
//
// A drawing set that has been through a scanner is a stack of images with a
// PDF wrapper: there are no lines or text in it to read out, so a page is
// rendered to a canvas and everything after works on that. pdf.js does the
// rendering, in a worker, from files served by this origin (see the
// vendor-assets plugin in vite.config.ts): the drawing never leaves the
// machine.

import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface PdfDoc {
  pages: number
  /** A page's size in inches. */
  size: (page: number) => Promise<{ w: number; h: number }>
  /** Render a page, or the part of it `clip` names (in inches from the
   *  page's top-left corner), at `dpi`. */
  render: (page: number, dpi: number, clip?: Clip) => Promise<HTMLCanvasElement>
  close: () => void
}

/** A rectangle on a page, in inches from its top-left corner. */
export interface Clip {
  x: number
  y: number
  w: number
  h: number
}

/** Browsers refuse a canvas much past this many pixels; a D-size sheet at
 *  300 dpi is 97 million. */
export const MAX_CANVAS_PIXELS = 60_000_000

/** The highest resolution a region can be rendered at without the canvas
 *  being refused, capped at what the reading needs. */
export function dpiFor(clip: { w: number; h: number }, want = 200): number {
  const fit = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1e-6, clip.w * clip.h))
  return Math.max(36, Math.min(want, Math.floor(fit)))
}

export async function openPdf(data: ArrayBuffer): Promise<PdfDoc> {
  const task = pdfjs.getDocument({
    data,
    wasmUrl: `${import.meta.env.BASE_URL}vendor/pdfjs/`,
    // A scanned sheet is one very large image; let it through whole.
    maxImageSize: -1,
  })
  const doc = await task.promise
  return {
    pages: doc.numPages,
    size: async (n) => {
      const page = await doc.getPage(n)
      const v = page.getViewport({ scale: 1 })
      return { w: v.width / 72, h: v.height / 72 }
    },
    render: async (n, dpi, clip) => {
      const page = await doc.getPage(n)
      const viewport = page.getViewport({ scale: dpi / 72 })
      const region = clip ?? { x: 0, y: 0, w: viewport.width / dpi, h: viewport.height / dpi }
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(region.w * dpi))
      canvas.height = Math.max(1, Math.round(region.h * dpi))
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('Canvas is not available')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        transform: [1, 0, 0, 1, -Math.round(region.x * dpi), -Math.round(region.y * dpi)],
      }).promise
      page.cleanup()
      return canvas
    },
    close: () => void task.destroy(),
  }
}
