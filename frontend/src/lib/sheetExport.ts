// The drawing sheet as a file: PDF at the paper's true size, or the same
// sheet as SVG or PNG.

import { captureDiagram, downloadBlob, localDate, softwareLabel } from './fileActions'
import { paperPoints, scheduleFor, sheetFileName, sheetSvg } from './sheet'
import { svgToPng } from './exportDiagram'
import { toCircuitJSON, useCircuitStore } from '../store/circuitStore'
import type { SheetJSON } from '../types/circuit'

/** The sheet, drawn around the canvas as it is on screen now. */
export async function renderSheet(sheet: SheetJSON): Promise<string | null> {
  const diagram = await captureDiagram({ bare: true })
  if (!diagram) return null
  const cs = useCircuitStore.getState()
  const schedule = sheet.scheduleBus ? scheduleFor(toCircuitJSON(cs), sheet.scheduleBus) : null
  return sheetSvg({ diagram, sheet, schedule, today: localDate(), software: await softwareLabel() }).svg
}

/** A PDF of one page, the size of the paper. Text stays text and lines
 *  stay lines, so it plots sharp at any size and can be searched. */
export async function sheetPdf(svg: string, paper: string): Promise<Blob> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import('jspdf'), import('svg2pdf.js')])
  const { w, h } = paperPoints(paper)
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [w, h], compress: true })
  // svg2pdf reads computed geometry, so the drawing is attached while it works.
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden'
  host.innerHTML = svg
  document.body.appendChild(host)
  try {
    await svg2pdf(host.firstElementChild as SVGSVGElement, doc, { x: 0, y: 0, width: w, height: h })
  } finally {
    host.remove()
  }
  return doc.output('blob')
}

export async function exportSheet(sheet: SheetJSON, kind: 'pdf' | 'svg' | 'png'): Promise<void> {
  const svg = await renderSheet(sheet)
  if (!svg) throw new Error('There is no drawing to put on a sheet')
  const file = sheetFileName(useCircuitStore.getState().name, sheet.sheetNo, kind)
  if (kind === 'svg') downloadBlob(file, new Blob([svg], { type: 'image/svg+xml' }))
  else if (kind === 'png') downloadBlob(file, await svgToPng(svg, 2))
  else downloadBlob(file, await sheetPdf(svg, sheet.paper))
}
