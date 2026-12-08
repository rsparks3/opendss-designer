// The one-line on a drawing sheet, as a record set is issued: a paper size,
// a border with zone marks, a title block down the right-hand edge, and the
// notes and a panel schedule beside the drawing.
//
// The sheet is built as one SVG, in points (72 to the inch) at the paper's
// true size, around the drawing the image export already produces. From
// there it is a PDF through svg2pdf, or an SVG or PNG as it stands. It is a
// pure function of its inputs, so the layout is tested without a browser.
//
// Nothing here is filled in for the user. Every string in the title block
// is theirs, an empty one prints as an empty box, and there is no seal:
// a drawing made here is a record of what is built, not a stamped design.

import type { CircuitJSON, SheetJSON, StudyInfoJSON } from '../types/circuit'

/** Landscape sheets, width by height in inches. */
export const PAPER_SIZES: Record<string, [number, number]> = {
  'ANSI B (11 × 17 in)': [17, 11],
  'ARCH C (18 × 24 in)': [24, 18],
  'ANSI D (22 × 34 in)': [34, 22],
  'ARCH D (24 × 36 in)': [36, 24],
  'ARCH E1 (30 × 42 in)': [42, 30],
  'ISO A3 (297 × 420 mm)': [16.535, 11.693],
  'ISO A1 (594 × 841 mm)': [33.11, 23.386],
}
export const DEFAULT_PAPER = 'ARCH D (24 × 36 in)'

export function paperPoints(paper: string): { w: number; h: number } {
  const [w, h] = PAPER_SIZES[paper] ?? PAPER_SIZES[DEFAULT_PAPER]
  return { w: Math.round(w * 72), h: Math.round(h * 72) }
}

/** A sheet for a project that has none: what the project already says
 *  about itself, and the rest blank. */
export function defaultSheet(study: StudyInfoJSON | null, circuitName: string): SheetJSON {
  return {
    paper: DEFAULT_PAPER,
    firm: study?.company ?? '',
    firmAddress: '',
    logo: null,
    project: study?.title || circuitName,
    projectAddress: '',
    projectNo: study?.caseName ?? '',
    sheetTitle: 'ELECTRICAL ONE-LINE DIAGRAM',
    sheetNo: 'E-1',
    issue: 'CURRENT BUILD — NOT FOR CONSTRUCTION',
    date: '',
    scale: 'NOT TO SCALE',
    drawn: study?.engineer ?? '',
    checked: '',
    approved: '',
    revisions: [],
    notes: '',
    scheduleBus: null,
    zones: true,
  }
}

// --- a panel schedule from the drawing ---------------------------------------

export interface ScheduleRow {
  no: number
  device: string
  kind: string
  amps: number | null
  serves: string
}

export interface Schedule {
  bus: string
  kv: number | null
  rows: ScheduleRow[]
}

const SWITCHES = new Set(['breaker', 'fuse', 'recloser', 'relay'])
const KIND: Record<string, string> = { breaker: 'Breaker', fuse: 'Fused switch', recloser: 'Recloser', relay: 'Relay breaker' }

/** The protective devices on a bus, left to right, and what each serves:
 *  the first named thing on the far side of it. */
export function scheduleFor(circuit: Pick<CircuitJSON, 'nodes' | 'edges'>, busId: string): Schedule | null {
  const byId = new Map(circuit.nodes.map((n) => [n.id, n]))
  const bus = byId.get(busId)
  if (!bus || bus.type !== 'busbar') return null
  const next = new Map<string, { node: string; handle: string; from: string }[]>()
  const link = (a: string, ah: string, b: string, bh: string) => {
    next.set(a, [...(next.get(a) ?? []), { node: b, handle: bh, from: ah }])
  }
  for (const e of circuit.edges) {
    link(e.source, e.sourceHandle ?? '', e.target, e.targetHandle ?? '')
    link(e.target, e.targetHandle ?? '', e.source, e.sourceHandle ?? '')
  }
  const name = (id: string) => String(byId.get(id)?.params.name ?? '')
  /** Past a device by its other terminal, to the first thing with a name
   *  that is not just another switch in the same run. */
  const serves = (device: string, entered: string): string => {
    const seen = new Set([busId, device])
    let frontier = (next.get(device) ?? []).filter((l) => l.from !== entered).map((l) => l.node)
    for (let depth = 0; depth < 6 && frontier.length; depth++) {
      const here = frontier.filter((id) => !seen.has(id))
      for (const id of here) seen.add(id)
      const named = here.map((id) => byId.get(id)!).filter((n) => n && !SWITCHES.has(n.type) && n.type !== 'note' && n.type !== 'zone')
      if (named.length) return named.map((n) => String(n.params.name ?? '')).filter(Boolean).join(', ')
      frontier = here.flatMap((id) => (next.get(id) ?? []).map((l) => l.node))
    }
    return ''
  }
  const found = (next.get(busId) ?? [])
    .map((l) => ({ node: byId.get(l.node)!, handle: l.handle }))
    .filter((l) => l.node && SWITCHES.has(l.node.type))
    .sort((p, q) => (p.node.position?.x ?? 0) - (q.node.position?.x ?? 0))
  const seen = new Set<string>()
  const rows: ScheduleRow[] = []
  for (const { node, handle } of found) {
    if (seen.has(node.id)) continue
    seen.add(node.id)
    const p = node.params
    const amps = Number(node.type === 'fuse' ? (p.ratedcurrent ?? p.normamps) : (p.normamps ?? p.phasetrip))
    rows.push({
      no: rows.length + 1,
      device: name(node.id),
      kind: KIND[node.type] ?? node.type,
      amps: Number.isFinite(amps) ? amps : null,
      serves: p.closed === false ? `${serves(node.id, handle)} (open)`.trim() : serves(node.id, handle),
    })
  }
  const kv = Number(bus.params.basekv)
  return { bus: name(busId), kv: Number.isFinite(kv) ? kv : null, rows }
}

// --- drawing ---------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const f = (v: number) => (Math.round(v * 100) / 100).toString()
const FONT = 'font-family="Helvetica, Arial, sans-serif"'
const INK = '#111'

/** Helvetica's average advance is near half an em; capitals run wider. A
 *  sheet's text is short labels, so an estimate that errs wide is enough to
 *  wrap by and never overruns its box. */
export function textWidth(text: string, size: number, bold = false): number {
  let em = 0
  for (const ch of text) {
    if (ch === ' ') em += 0.28
    else if (/[A-Z0-9—–]/.test(ch)) em += 0.67
    else if (/[ijl.,:;'|!]/.test(ch)) em += 0.27
    else if (/[mwMW@]/.test(ch)) em += 0.85
    else em += 0.53
  }
  return em * size * (bold ? 1.06 : 1)
}

export function wrapText(text: string, width: number, size: number, bold = false): string[] {
  const out: string[] = []
  for (const para of text.split(/\r?\n/)) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tried = line ? `${line} ${word}` : word
      if (line && textWidth(tried, size, bold) > width) {
        out.push(line)
        line = word
      } else line = tried
    }
    out.push(line)
  }
  return out
}

interface TextOpts {
  size: number
  bold?: boolean
  anchor?: 'start' | 'middle' | 'end'
  fill?: string
  spacing?: number
}

function text(x: number, y: number, s: string, o: TextOpts): string {
  if (!s) return ''
  return (
    `<text x="${f(x)}" y="${f(y)}" ${FONT} font-size="${f(o.size)}"` +
    (o.bold ? ' font-weight="700"' : '') +
    (o.anchor && o.anchor !== 'start' ? ` text-anchor="${o.anchor}"` : '') +
    (o.spacing ? ` letter-spacing="${f(o.spacing)}"` : '') +
    ` fill="${o.fill ?? INK}">${esc(s)}</text>`
  )
}

const line = (x1: number, y1: number, x2: number, y2: number, w = 0.6): string =>
  `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${INK}" stroke-width="${w}"/>`

const rect = (x: number, y: number, w: number, h: number, sw = 0.6): string =>
  `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="none" stroke="${INK}" stroke-width="${sw}"/>`

export interface SheetInput {
  /** The drawing, as lib/exportDiagram writes it (no caption, no block). */
  diagram: string
  sheet: SheetJSON
  schedule?: Schedule | null
  /** Printed when the sheet gives no date. */
  today: string
  /** "OpenDSS Designer 0.9.0", in small print at the foot. */
  software: string
}

/** The sizes the layout works from, exposed so a test can ask where things
 *  are without parsing the drawing. */
export interface SheetLayout {
  w: number
  h: number
  /** Inside the border, left of the title block. */
  area: { x: number; y: number; w: number; h: number }
  /** The title block's column. */
  block: { x: number; y: number; w: number; h: number }
  /** Where the drawing landed, and the scale it was fitted at. */
  drawing: { x: number; y: number; w: number; h: number; scale: number }
}

/** A drawing's own size and contents, out of its <svg> wrapper. */
export function unwrapSvg(svg: string): { minX: number; minY: number; w: number; h: number; inner: string } {
  const open = /<svg\b[^>]*>/.exec(svg)
  if (!open) throw new Error('Not an SVG drawing')
  const vb = /viewBox="([-\d.e]+)[ ,]+([-\d.e]+)[ ,]+([-\d.e]+)[ ,]+([-\d.e]+)"/.exec(open[0])
  const wAttr = /\bwidth="([\d.]+)"/.exec(open[0])
  const hAttr = /\bheight="([\d.]+)"/.exec(open[0])
  const w = vb ? Number(vb[3]) : Number(wAttr?.[1])
  const h = vb ? Number(vb[4]) : Number(hAttr?.[1])
  if (!(w > 0) || !(h > 0)) throw new Error('The drawing has no size')
  const start = open.index + open[0].length
  const end = svg.lastIndexOf('</svg>')
  return { minX: vb ? Number(vb[1]) : 0, minY: vb ? Number(vb[2]) : 0, w, h, inner: svg.slice(start, end < 0 ? undefined : end) }
}

export function sheetSvg(input: SheetInput): { svg: string; layout: SheetLayout } {
  const { sheet, schedule } = input
  const { w: W, h: H } = paperPoints(sheet.paper)
  const out: string[] = []
  const margin = W < 1400 ? 27 : 36
  const u = W / 2592 // 1 on ARCH D: text sizes scale with the sheet
  const size = (pt: number) => Math.max(5, pt * Math.max(0.62, Math.min(1.25, u)))

  // --- border and zone marks ---
  const bx = margin
  const by = margin
  const bw = W - margin * 2
  const bh = H - margin * 2
  out.push(rect(bx, by, bw, bh, 1.6))
  const colW = Math.max(144, Math.min(230, W * 0.078))
  const block = { x: bx + bw - colW, y: by, w: colW, h: bh }
  out.push(line(block.x, by, block.x, by + bh, 1.6), line(block.x - 3, by, block.x - 3, by + bh, 0.5))
  const area = { x: bx, y: by, w: bw - colW - 3, h: bh }
  if (sheet.zones !== false) {
    const cols = 6
    const rows = 4
    for (let i = 0; i <= cols; i++) {
      const x = area.x + (area.w * i) / cols
      if (i > 0 && i < cols) out.push(line(x, by - 6, x, by, 0.6), line(x, by + bh, x, by + bh + 6, 0.6))
      if (i < cols) {
        const cx = x + area.w / cols / 2
        out.push(text(cx, by - 8, String(i + 1), { size: size(7), anchor: 'middle' }))
        out.push(text(cx, by + bh + 14, String(i + 1), { size: size(7), anchor: 'middle' }))
      }
    }
    for (let j = 0; j <= rows; j++) {
      const y = by + (bh * j) / rows
      if (j > 0 && j < rows) out.push(line(bx - 6, y, bx, y, 0.6), line(bx + bw, y, bx + bw + 6, y, 0.6))
      if (j < rows) {
        const cy = y + bh / rows / 2 + 2.5
        const letter = String.fromCharCode(65 + rows - 1 - j)
        out.push(text(bx - 14, cy, letter, { size: size(7), anchor: 'middle' }))
        out.push(text(bx + bw + 14, cy, letter, { size: size(7), anchor: 'middle' }))
      }
    }
  }

  // --- title block: fixed parts from the foot up, the firm from the top down ---
  const pad = colW * 0.06
  const inner = colW - pad * 2
  const left = block.x + pad
  const right = block.x + colW - pad
  const mid = block.x + colW / 2
  const label = (y: number, s: string) => text(right, y, s, { size: size(7.5), bold: true, anchor: 'end' })
  let foot = by + bh

  // The issue line.
  const issueH = size(22)
  foot -= issueH
  out.push(line(block.x, foot, block.x + colW, foot, 1.2))
  const issueLines = wrapText(sheet.issue.toUpperCase(), inner, size(8), true).slice(0, 2)
  issueLines.forEach((s, i) =>
    out.push(text(mid, foot + issueH / 2 + size(3) + (i - (issueLines.length - 1) / 2) * size(9), s, { size: size(8), bold: true, anchor: 'middle' })),
  )

  // Sheet number.
  const numH = colW * 0.36
  foot -= numH
  out.push(line(block.x, foot, block.x + colW, foot, 0.6), label(foot + size(9), 'Sheet'))
  const numSize = Math.min(colW * 0.2, (inner / Math.max(1, textWidth(sheet.sheetNo, 1, true))) * 0.95)
  out.push(text(mid, foot + numH * 0.72, sheet.sheetNo, { size: numSize, bold: true, anchor: 'middle' }))

  // Sheet title.
  const titleSize = colW * 0.075
  const titleLines = wrapText(sheet.sheetTitle.toUpperCase(), inner, titleSize).slice(0, 4)
  const titleH = Math.max(colW * 0.42, size(16) + titleLines.length * titleSize * 1.25 + pad)
  foot -= titleH
  out.push(line(block.x, foot, block.x + colW, foot, 0.6), label(foot + size(9), 'Title'))
  titleLines.forEach((s, i) =>
    out.push(text(mid, foot + size(16) + titleSize + i * titleSize * 1.25, s, { size: titleSize, anchor: 'middle', spacing: titleSize * 0.06 })),
  )

  // Sheet information.
  const rowH = size(12)
  const info: [string, string][] = [
    ['Date', sheet.date.trim() || input.today],
    ['Job Number', sheet.projectNo],
    ['Scale', sheet.scale],
    ['Drawn', sheet.drawn],
    ['Checked', sheet.checked],
    ['Approved', sheet.approved],
  ]
  foot -= info.length * rowH + size(4)
  const infoTop = foot
  info.forEach(([k, v], i) => {
    const y = infoTop + (i + 1) * rowH
    out.push(text(left, y - size(3), k, { size: size(6.5) }))
    out.push(text(right, y - size(3), v, { size: size(6.5), anchor: 'end' }))
    out.push(line(left, y, right, y, 0.35))
  })
  foot -= size(13)
  out.push(line(block.x, foot, block.x + colW, foot, 0.6), label(foot + size(9), 'Sheet Information'))

  // Revisions: the rows there are, and blank ones to write on.
  const revs = sheet.revisions.filter((r) => r.no || r.description || r.date)
  const revRows = Math.max(5, revs.length)
  const c1 = left + inner * 0.2
  const c2 = left + inner * 0.72
  foot -= size(12)
  out.push(label(foot + size(9), 'Revisions'))
  foot -= (revRows + 1) * rowH
  const revTop = foot
  out.push(rect(left, revTop, inner, (revRows + 1) * rowH, 0.5))
  out.push(line(c1, revTop, c1, revTop + (revRows + 1) * rowH, 0.35), line(c2, revTop, c2, revTop + (revRows + 1) * rowH, 0.35))
  for (let i = 1; i <= revRows; i++) out.push(line(left, revTop + i * rowH, right, revTop + i * rowH, 0.35))
  const head = revTop + rowH - size(3.5)
  out.push(
    text((left + c1) / 2, head, 'NUMBER', { size: size(5.5), anchor: 'middle' }),
    text((c1 + c2) / 2, head, 'ISSUE', { size: size(5.5), anchor: 'middle' }),
    text((c2 + right) / 2, head, 'DATE', { size: size(5.5), anchor: 'middle' }),
  )
  revs.forEach((r, i) => {
    const y = revTop + (i + 2) * rowH - size(3.5)
    out.push(
      text((left + c1) / 2, y, r.no, { size: size(6), anchor: 'middle' }),
      text(c1 + 3, y, wrapText(r.description, c2 - c1 - 6, size(6))[0] ?? '', { size: size(6) }),
      text((c2 + right) / 2, y, r.date, { size: size(6), anchor: 'middle' }),
    )
  })
  foot -= pad
  out.push(line(block.x, foot, block.x + colW, foot, 0.6))
  const fixedTop = foot

  // The firm, from the top.
  let top = by + pad
  if (sheet.logo) {
    const lh = colW * 0.34
    out.push(
      `<image x="${f(left)}" y="${f(top)}" width="${f(inner)}" height="${f(lh)}" preserveAspectRatio="xMidYMid meet" href="${esc(sheet.logo)}"/>`,
    )
    top += lh + pad * 0.6
  }
  if (sheet.firm.trim()) {
    const firmSize = colW * 0.085
    const lines = wrapText(sheet.firm.toUpperCase(), inner * 0.88, firmSize * 1.3, true).slice(0, 3)
    lines.forEach((s, i) =>
      out.push(text(mid, top + firmSize * 1.1 + i * firmSize * 1.3, s, { size: firmSize, bold: true, anchor: 'middle', spacing: firmSize * 0.28 })),
    )
    top += lines.length * firmSize * 1.3 + pad * 0.7
  }
  for (const s of wrapText(sheet.firmAddress, inner, size(6.5)).slice(0, 6)) {
    top += size(8)
    out.push(text(right, top, s, { size: size(6.5), anchor: 'end' }))
  }
  top += pad
  out.push(line(left, top, right, top, 2))

  // The project, centred in what is left between the two.
  const projSize = colW * 0.082
  const projLines = wrapText(sheet.project.toUpperCase(), inner, projSize, true).slice(0, 4)
  const addrLines = wrapText(sheet.projectAddress, inner - pad, size(7)).slice(0, 4)
  const boxH = addrLines.length ? addrLines.length * size(9) + size(8) : 0
  const projH = projLines.length * projSize * 1.2 + (boxH ? boxH + pad * 0.6 : 0)
  let py = Math.max(top + pad, (top + fixedTop) / 2 - projH / 2)
  projLines.forEach((s, i) => out.push(text(mid, py + projSize + i * projSize * 1.2, s, { size: projSize, bold: true, anchor: 'middle' })))
  py += projLines.length * projSize * 1.2 + pad * 0.6
  if (boxH && py + boxH < fixedTop) {
    out.push(rect(left, py, inner, boxH, 0.5))
    addrLines.forEach((s, i) => out.push(text(mid, py + size(10) + i * size(9), s, { size: size(7), anchor: 'middle' })))
  }
  // Small print: what made it. Inside the block, above the fixed parts.
  out.push(text(left, fixedTop - size(4), input.software, { size: size(5), fill: '#555' }))

  // --- notes and schedule: a band along the foot of the drawing area ---
  const gap = Math.max(14, size(20))
  const body = size(8)
  const leading = body * 1.55
  const noteLines: string[] = []
  const notes = sheet.notes.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  const notesW = area.w * (schedule?.rows.length ? 0.4 : 0.6)
  notes.forEach((n, i) => {
    const wrapped = wrapText(n.replace(/^\d+[.)]\s*/, ''), notesW - body * 3, body)
    wrapped.forEach((s, j) => noteLines.push(j === 0 ? `${i + 1}.\t${s}` : `\t${s}`))
  })
  const headH = size(11) * 2.2
  const schedRows = schedule?.rows ?? []
  const wantH = Math.max(
    noteLines.length ? headH + noteLines.length * leading : 0,
    schedRows.length ? headH + leading * 1.4 + (schedRows.length + 1) * leading : 0,
  )
  const bandH = wantH ? Math.min(area.h * 0.45, wantH + gap) : 0
  const bandTop = area.y + area.h - bandH
  const fits = Math.max(0, Math.floor((bandH - gap - headH) / leading))
  if (noteLines.length) {
    const nx = area.x + gap
    let y = bandTop + size(11)
    out.push(text(nx, y, 'NOTES:', { size: size(11), bold: true }))
    out.push(line(nx, y + 2.5, nx + textWidth('NOTES:', size(11), true), y + 2.5, 0.8))
    y += headH - size(11)
    noteLines.slice(0, fits).forEach((s) => {
      const [n, t] = s.split('\t')
      y += leading
      if (n) out.push(text(nx, y, n, { size: body }))
      out.push(text(nx + body * 2.6, y, t, { size: body }))
    })
    if (noteLines.length > fits) out.push(text(nx + body * 2.6, y + leading, '(more notes than fit on this sheet size)', { size: body, fill: '#a00' }))
  }
  if (schedule && schedRows.length) {
    const sw = Math.min(area.w * 0.5, size(430))
    const sx = area.x + area.w - gap - sw
    let y = bandTop + size(11)
    const title = `${schedule.bus.toUpperCase()} SCHEDULE`
    out.push(text(sx + sw / 2, y, title, { size: size(11), bold: true, anchor: 'middle' }))
    y += leading * 1.1
    if (schedule.kv) out.push(text(sx + sw / 2, y, `${fmtVolts(schedule.kv)}, 3-PHASE`, { size: body, anchor: 'middle' }))
    y += headH - size(11)
    const cols = [0, 0.1, 0.42, 0.58] // CKT, DEVICE, AMPS, SERVING
    const at = (i: number) => sx + sw * cols[i]
    const heads = ['CKT', 'DEVICE', 'AMPS', 'SERVING']
    heads.forEach((hd, i) => out.push(text(at(i), y, hd, { size: body, bold: true })))
    out.push(line(sx, y + 3, sx + sw, y + 3, 0.6))
    const room = Math.max(0, fits - 2)
    schedRows.slice(0, room).forEach((r) => {
      y += leading
      out.push(
        text(at(0), y, String(r.no), { size: body }),
        text(at(1), y, wrapText(r.device, sw * 0.3, body)[0] ?? '', { size: body }),
        text(at(2), y, r.amps == null ? '—' : String(r.amps), { size: body }),
        text(at(3), y, wrapText(r.serves || 'SPACE', sw * 0.42, body)[0] ?? '', { size: body }),
      )
    })
    if (schedRows.length > room) out.push(text(at(1), y + leading, `(${schedRows.length - room} more rows than fit on this sheet size)`, { size: body, fill: '#a00' }))
  }

  // --- the drawing, fitted into what is left, with its caption under it ---
  const d = unwrapSvg(input.diagram)
  const capSize = size(13)
  const capH = capSize * 3
  const room = { x: area.x + gap, y: area.y + gap, w: area.w - gap * 2, h: area.h - bandH - gap * 2 - capH }
  // Never larger than life: one drawing unit to a point makes a symbol
  // about half an inch, as on a plotted one-line.
  const scale = Math.min(room.w / d.w, room.h / d.h, 1)
  const dw = d.w * scale
  const dh = d.h * scale
  const dx = room.x + (room.w - dw) / 2
  const dy = room.y + (room.h - dh) / 2
  out.push(
    `<g transform="translate(${f(dx)} ${f(dy)}) scale(${scale.toFixed(5)}) translate(${f(-d.minX)} ${f(-d.minY)})">${d.inner}</g>`,
  )
  const caption = sheet.sheetTitle.trim().toUpperCase() || 'ONE-LINE DIAGRAM'
  const cy = dy + dh + capSize * 1.6
  const cw = textWidth(caption, capSize)
  out.push(text(dx + dw / 2, cy, caption, { size: capSize, anchor: 'middle', spacing: capSize * 0.04 }))
  out.push(line(dx + dw / 2 - cw / 2 - 2, cy + 3, dx + dw / 2 + cw / 2 + 2, cy + 3, 1))
  if (sheet.scale.trim()) out.push(text(dx + dw / 2 - cw / 2 - 2, cy + capSize * 0.9, sheet.scale.toUpperCase(), { size: size(6.5) }))

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n` +
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>\n` +
    out.filter(Boolean).join('\n') +
    '\n</svg>\n'
  return { svg, layout: { w: W, h: H, area, block, drawing: { x: dx, y: dy, w: dw, h: dh, scale } } }
}

export function fmtVolts(kv: number): string {
  const v = Math.round(kv * 1000)
  if (v === 480) return '480/277 VOLT'
  if (v === 208) return '208Y/120 VOLT'
  return kv >= 1 ? `${+kv.toPrecision(4)} kV` : `${v} VOLT`
}

/** "wfhs-one-line-E-600.pdf" */
export function sheetFileName(circuit: string, sheetNo: string, ext: string): string {
  const slug = (s: string) => s.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return [slug(circuit) || 'one-line', slug(sheetNo)].filter(Boolean).join('-') + `.${ext}`
}
