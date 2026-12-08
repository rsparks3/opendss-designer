import { useEffect, useMemo, useRef, useState } from 'react'
import { fitView, pickFiles } from '../lib/fileActions'
import { api } from '../lib/api'
import { buildCircuit } from '../lib/pdfImport/build'
import { binarize, detect, type Bitmap, type Box, type Draft } from '../lib/pdfImport/detect'
import { applyFixes, proposeFixes, type Fix } from '../lib/pdfImport/fixes'
import { readText } from '../lib/pdfImport/ocr'
import { dpiFor, openPdf, type Clip, type PdfDoc } from '../lib/pdfImport/pdf'
import { KIND_CHOICES, KIND_LABELS, keynoteList, reviewItems, sheetNotes, summarize, type ItemKind, type ReviewItem } from '../lib/pdfImport/review'
import { conductorLabel, parseConductor } from '../lib/pdfImport/conductors'
import { defaultSheet } from '../lib/sheet'
import { canvasBlob, deleteUnderlayImage, newUnderlayId, saveUnderlayImage } from '../lib/underlay'
import { useCircuitStore } from '../store/circuitStore'
import type { CircuitJSON } from '../types/circuit'
import { useResultsStore } from '../store/resultsStore'
import { useUiStore } from '../store/uiStore'

/** Flow units per inch of sheet when a page is only laid down to trace. */
const TRACE_SCALE = 250
/** Pixels across the page preview the region is drawn on. */
const PREVIEW_WIDTH = 1500

type Step = 'file' | 'region' | 'reading' | 'check' | 'fix'

/** A circuit built from the reading, and what the validator makes of it. */
interface Built {
  circuit: CircuitJSON
  scale: number
  notes: string[]
  fixes: Fix[]
  /** Fixes already applied, in passes. */
  applied: number
}

interface Reading {
  canvas: HTMLCanvasElement
  dpi: number
  draft: Draft
  items: ReviewItem[]
  /** The sheet's conductor notes, for the drawing sheet. */
  notes: string
}

const flash = (msg: string, kind: 'error' | 'info' = 'info', ms = 9000) =>
  useResultsStore.getState().setFlash(msg, kind, ms)

/** File → Import from → One-line from a PDF.
 *
 *  Four steps: pick the page, mark the part of it that is the one-line, let
 *  the drawing be read, then check what was read against the scan before
 *  any of it becomes a circuit. The scan stays behind the finished drawing
 *  so the checking can go on in the editor. Everything happens in this
 *  browser: the PDF is not uploaded. */
export default function PdfImportWizard({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>('file')
  const [doc, setDoc] = useState<PdfDoc | null>(null)
  const [fileName, setFileName] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<{ w: number; h: number } | null>(null)
  const [preview, setPreview] = useState<HTMLCanvasElement | null>(null)
  /** The marked region, as fractions of the page. */
  const [region, setRegion] = useState<Box | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [serviceV, setServiceV] = useState('480')
  const [utilityKv, setUtilityKv] = useState('12.47')
  const [name, setName] = useState('')
  const [reading, setReading] = useState<Reading | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'doubt'>('all')
  const [built, setBuilt] = useState<Built | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => box.current?.focus(), [])
  useEffect(() => () => doc?.close(), [doc])

  const fail = (what: string, err: unknown) => {
    setBusy('')
    setError(`${what}: ${err instanceof Error ? err.message : String(err)}`)
  }

  const choose = async () => {
    const [file] = await pickFiles('.pdf,application/pdf')
    if (!file) return
    setError('')
    setBusy('Opening the PDF…')
    try {
      doc?.close()
      const opened = await openPdf(await file.arrayBuffer())
      setDoc(opened)
      setFileName(file.name)
      setName(file.name.replace(/\.pdf$/i, ''))
      setPage(1)
      setPreview(null)
      setRegion(null)
      setBusy('')
    } catch (err) {
      fail('That file could not be opened as a PDF', err)
    }
  }

  const showPage = async () => {
    if (!doc) return
    setError('')
    setBusy(`Rendering page ${page}…`)
    try {
      const size = await doc.size(page)
      const canvas = await doc.render(page, Math.min(150, PREVIEW_WIDTH / size.w))
      setPageSize(size)
      setPreview(canvas)
      setRegion(null)
      setStep('region')
      setBusy('')
    } catch (err) {
      fail(`Page ${page} could not be rendered`, err)
    }
  }

  /** The marked region, or the whole page, in inches. */
  const clip = (): Clip | null => {
    if (!pageSize) return null
    const r = region ?? { x0: 0, y0: 0, x1: 1, y1: 1 }
    return { x: r.x0 * pageSize.w, y: r.y0 * pageSize.h, w: (r.x1 - r.x0) * pageSize.w, h: (r.y1 - r.y0) * pageSize.h }
  }

  const read = async () => {
    const c = clip()
    if (!doc || !c) return
    setError('')
    setStep('reading')
    try {
      const dpi = dpiFor(c)
      setBusy(`Rendering the region at ${dpi} dpi…`)
      const canvas = await doc.render(page, dpi, c)
      setBusy('Finding conductors and symbols…')
      await nextFrame()
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      const bm: Bitmap = binarize(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
      const draft = detect(bm, { dpi })
      if (!draft.nets.some((n) => n.bus)) {
        setStep('region')
        setBusy('')
        setError(
          'No buses were found in that region. Mark the one-line more closely, or use “Trace by hand” to lay the page ' +
            'behind the canvas and draw over it.',
        )
        return
      }
      setBusy('Reading the lettering…')
      const lines = await readText(bm, draft, (done, total) => setBusy(`Reading the lettering… ${done} of ${total}`))
      setReading({ canvas, dpi, draft, items: reviewItems(draft, lines), notes: keynoteList(sheetNotes(lines)) })
      setStep('check')
      setBusy('')
    } catch (err) {
      setStep('region')
      fail('The drawing could not be read', err)
    }
  }

  /** Lay the page behind the drawing that is open, and nothing else. */
  const trace = async () => {
    const c = clip()
    if (!doc || !c) return
    setError('')
    setBusy('Rendering the page…')
    try {
      const dpi = dpiFor(c, 150)
      const canvas = await doc.render(page, dpi, c)
      await placeUnderlay(canvas, TRACE_SCALE / dpi, `${fileName} p.${page}`)
      fitView()
      flash('The page is behind the drawing: place elements over it from the palette. View → Underlay hides or fades it.')
      onClose()
    } catch (err) {
      fail('The page could not be placed', err)
    }
  }

  /** What the validator says of a circuit, as repairs to offer. A server
   *  that cannot be reached is not a reason to hold the import up. */
  const findFixes = async (circuit: CircuitJSON): Promise<Fix[]> => {
    try {
      return proposeFixes(circuit, (await api.validate(circuit)).issues)
    } catch {
      return []
    }
  }

  /** Build from the checked rows, then offer repairs if any are needed. */
  const create = async () => {
    if (!reading) return
    setError('')
    setBusy('Building the one-line…')
    try {
      const made = buildCircuit(reading.draft, reading.items, {
        name: name.trim() || 'one-line',
        systemKv: (Number(serviceV) || 480) / 1000,
        utilityKv: Number(utilityKv) || 12.47,
      })
      setBusy('Checking that it will solve…')
      const fixes = await findFixes(made.circuit)
      setBusy('')
      // Nothing to repair and nothing in the way: a note or two is not
      // worth a step of its own.
      if (!fixes.some((f) => f.apply || f.severity === 'error')) return void finish({ ...made, fixes, applied: 0 })
      setBuilt({ ...made, fixes, applied: 0 })
      setChosen(new Set(fixes.filter((f) => f.recommended && f.apply).map((f) => f.id)))
      setStep('fix')
    } catch (err) {
      fail('The one-line could not be built', err)
    }
  }

  /** Apply the ticked repairs and look again: one repair can settle, or
   *  uncover, another. */
  const applyChosen = async () => {
    if (!built) return
    setBusy('Applying and checking again…')
    const circuit = applyFixes(built.circuit, built.fixes, chosen)
    const fixes = await findFixes(circuit)
    setBuilt({ ...built, circuit, fixes, applied: built.applied + chosen.size })
    setChosen(new Set(fixes.filter((f) => f.recommended && f.apply).map((f) => f.id)))
    setBusy('')
  }

  const finish = async (b: Built) => {
    if (!reading) return
    const cs = useCircuitStore.getState()
    if (cs.nodes.length > 0 && cs.dirty && !window.confirm('Discard unsaved changes and replace the drawing with this one?')) return
    setBusy('Placing the one-line…')
    try {
      const old = cs.underlay?.id
      cs.loadCircuit(b.circuit)
      useCircuitStore.setState({ projectId: null })
      useUiStore.getState().setFileHandle(null)
      useResultsStore.setState({ result: null, stale: false, issues: [] })
      if (old) void deleteUnderlayImage(old)
      await placeUnderlay(reading.canvas, b.scale, `${fileName} p.${page}`)
      // The sheet's own conductor notes start the drawing sheet's notes.
      if (reading.notes) useCircuitStore.getState().setSheet({ ...defaultSheet(null, b.circuit.name), notes: reading.notes })
      fitView()
      const errors = b.fixes.filter((f) => f.severity === 'error').length
      flash(
        [
          `Imported ${summarize(reading.items)}. The scan is behind the drawing to check against.`,
          ...(b.applied ? [`${b.applied} recommended fix${b.applied === 1 ? ' was' : 'es were'} applied.`] : []),
          ...(errors ? [`${errors} problem${errors === 1 ? '' : 's'} still to fix before it will solve: see the Problems tab.`] : []),
          ...b.notes,
        ].join('\n'),
        'info',
        20000,
      )
      onClose()
    } catch (err) {
      fail('The one-line could not be placed', err)
    }
  }

  const update = (id: string, patch: Partial<ReviewItem>) =>
    setReading((r) => (r ? { ...r, items: r.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) } : r))

  const shown = useMemo(
    () => (reading?.items ?? []).filter((i) => filter === 'all' || i.confidence < 0.7 || !i.read),
    [reading, filter],
  )
  const doubts = (reading?.items ?? []).filter((i) => i.confidence < 0.7).length

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className={`modal-box wide pdf-wizard${step === 'check' || step === 'region' || step === 'fix' ? ' pdf-wizard-large' : ''}`}
        role="dialog"
        aria-label="Import a one-line from a PDF"
        tabIndex={-1}
        ref={box}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="modal-title">One-line from a PDF</div>
        <ol className="pdf-steps" aria-label="Steps">
          {(['Page', 'Region', 'Read', 'Check', 'Fix'] as const).map((label, i) => (
            <li key={label} className={['file', 'region', 'reading', 'check', 'fix'].indexOf(step) === i ? 'current' : ''}>
              {i + 1}. {label}
            </li>
          ))}
        </ol>
        {error && <div className="modal-error" role="alert">{error}</div>}

        {step === 'file' && (
          <>
            <div className="library-note">
              Reads a one-line diagram off a page of a drawing set, scanned or not, into an editable circuit: buses,
              breakers, transformers, fused and transfer switches, generators and the feeders to panels. The PDF is
              read in this browser and is not uploaded. What is read is a draft, and the next steps are for checking it.
            </div>
            <div className="pdf-row">
              <button type="button" onClick={() => void choose()} disabled={!!busy}>
                {doc ? 'Choose another PDF…' : 'Choose a PDF…'}
              </button>
              {doc && (
                <span className="gis-meta">
                  {fileName} · {doc.pages} page{doc.pages === 1 ? '' : 's'}
                </span>
              )}
            </div>
            {doc && (
              <label className="pdf-inline">
                Page with the one-line
                <input
                  type="number"
                  min={1}
                  max={doc.pages}
                  value={page}
                  aria-label="Page number"
                  onChange={(e) => setPage(Math.min(doc.pages, Math.max(1, Math.round(Number(e.target.value)) || 1)))}
                />
                <span className="gis-meta">of {doc.pages}</span>
              </label>
            )}
          </>
        )}

        {step === 'region' && preview && (
          <>
            <div className="library-note">
              Drag a box around the one-line. Take in its numbered conductor notes if it has them (they size the
              conductors their keynotes are on), and leave out the title block and schedules. With no box the whole
              page is read.
            </div>
            <RegionPicker canvas={preview} region={region} onChange={setRegion} />
            <div className="pdf-row">
              <label className="pdf-inline">
                Name
                <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Circuit name" />
              </label>
              <label className="pdf-inline" title="Line-to-line voltage of the main bus the drawing shows">
                Service voltage
                <input type="number" value={serviceV} onChange={(e) => setServiceV(e.target.value)} aria-label="Service voltage in volts" />
                <span className="gis-meta">V</span>
              </label>
              <label className="pdf-inline" title="Line-to-line voltage on the utility's side of the service transformer">
                Utility voltage
                <input type="number" value={utilityKv} onChange={(e) => setUtilityKv(e.target.value)} aria-label="Utility voltage in kilovolts" />
                <span className="gis-meta">kV</span>
              </label>
            </div>
          </>
        )}

        {step === 'reading' && <div className="pdf-busy" role="status">{busy || 'Working…'}</div>}

        {step === 'check' && reading && (
          <>
            <div className="library-note">
              Read: {summarize(reading.items)}. Check each row against the scan — hover a row to see where it is —
              and correct the kind, name and ratings. Untick anything that is not part of the circuit.
              {doubts > 0 && ` ${doubts} row${doubts === 1 ? ' is' : 's are'} marked as uncertain.`}
            </div>
            <div className="pdf-check">
              <Scan reading={reading} hover={hover} onHover={setHover} />
              <div className="pdf-table-wrap">
                <div className="pdf-row">
                  <label className="prefs-radio">
                    <input type="radio" checked={filter === 'all'} onChange={() => setFilter('all')} /> All {reading.items.length}
                  </label>
                  <label className="prefs-radio">
                    <input type="radio" checked={filter === 'doubt'} onChange={() => setFilter('doubt')} /> Uncertain or unlabelled
                  </label>
                </div>
                <table className="gis-map pdf-table">
                  <thead>
                    <tr>
                      <th></th>
                      <th>Kind</th>
                      <th>Name</th>
                      <th>Rating</th>
                      <th>Read from the sheet</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((it) => (
                      <tr
                        key={it.id}
                        className={`${hover === it.id ? 'hover' : ''}${it.confidence < 0.7 ? ' doubt' : ''}${it.include ? '' : ' off'}`}
                        onMouseEnter={() => setHover(it.id)}
                        onFocus={() => setHover(it.id)}
                      >
                        <td>
                          <input
                            type="checkbox"
                            checked={it.include}
                            aria-label={`Include ${it.name}`}
                            onChange={(e) => update(it.id, { include: e.target.checked })}
                          />
                        </td>
                        <td>
                          <select
                            value={it.kind}
                            aria-label={`Kind of ${it.name}`}
                            disabled={KIND_CHOICES[it.family].length < 2}
                            onChange={(e) => update(it.id, { kind: e.target.value as ItemKind, confidence: 1 })}
                          >
                            {KIND_CHOICES[it.family].map((k) => (
                              <option key={k} value={k}>{KIND_LABELS[k]}</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            value={it.name}
                            aria-label={it.kind === 'conductor' ? 'Keynote number' : 'Name'}
                            placeholder={it.kind === 'conductor' ? 'keynote no.' : ''}
                            onChange={(e) => update(it.id, { name: e.target.value })}
                          />
                        </td>
                        <td className="pdf-ratings">
                          <Ratings item={it} onChange={(patch) => update(it.id, patch)} />
                        </td>
                        <td className="gis-meta">{it.read || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {step === 'fix' && built && reading && (
          <FixStep
            built={built}
            reading={reading}
            chosen={chosen}
            hover={hover}
            onHover={setHover}
            onToggle={(id) =>
              setChosen((c) => {
                const next = new Set(c)
                if (!next.delete(id)) next.add(id)
                return next
              })
            }
          />
        )}

        {busy && step !== 'reading' && <div className="pdf-busy" role="status">{busy}</div>}

        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          {step === 'file' && (
            <button type="button" className="modal-primary" disabled={!doc || !!busy} onClick={() => void showPage()}>
              Next
            </button>
          )}
          {step === 'region' && (
            <>
              <button type="button" onClick={() => setStep('file')} disabled={!!busy}>Back</button>
              <button
                type="button"
                disabled={!!busy}
                title="Lay this page behind the drawing that is open, to draw over by hand"
                onClick={() => void trace()}
              >
                Trace by hand
              </button>
              <button type="button" className="modal-primary" disabled={!!busy} onClick={() => void read()}>
                Read the drawing
              </button>
            </>
          )}
          {step === 'fix' && built && (
            <>
              <button type="button" onClick={() => setStep('check')} disabled={!!busy}>Back</button>
              <button
                type="button"
                disabled={!!busy}
                title="Place the one-line as it is; what is left shows in the Problems tab"
                onClick={() => void finish(built)}
              >
                {built.fixes.some((f) => f.apply) ? 'Skip fixes' : 'Finish'}
              </button>
              {built.fixes.some((f) => f.apply) && (
                <button type="button" className="modal-primary" disabled={!!busy || chosen.size === 0} onClick={() => void applyChosen()}>
                  Apply {chosen.size} fix{chosen.size === 1 ? '' : 'es'}
                </button>
              )}
            </>
          )}
          {step === 'check' && (
            <>
              <button type="button" onClick={() => setStep('region')} disabled={!!busy}>Back</button>
              <button type="button" className="modal-primary" disabled={!!busy} onClick={() => void create()}>
                Create one-line
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)))

/** Store a rendered page and lay it behind the drawing at `scale` flow
 *  units per pixel. */
async function placeUnderlay(canvas: HTMLCanvasElement, scale: number, name: string) {
  const id = newUnderlayId()
  await saveUnderlayImage(id, await canvasBlob(canvas))
  useCircuitStore.getState().setUnderlay({
    id,
    name,
    x: 0,
    y: 0,
    width: Math.round(canvas.width * scale),
    height: Math.round(canvas.height * scale),
    opacity: 0.3,
    visible: true,
  })
}

/** The optional last step: what the validator found in the circuit just
 *  built, as repairs to accept or decline, each shown on the scan. */
function FixStep({
  built,
  reading,
  chosen,
  hover,
  onHover,
  onToggle,
}: {
  built: Built
  reading: Reading
  chosen: Set<string>
  hover: string | null
  onHover: (id: string | null) => void
  onToggle: (id: string) => void
}) {
  const errors = built.fixes.filter((f) => f.severity === 'error').length
  const repairs = built.fixes.filter((f) => f.apply).length
  // A built element's id is "pdf_" and the row it came from: d12, n3, s1_N.
  const rowOf = (nodeId: string) => nodeId.replace(/^pdf_/, '').replace(/_(N|E|zone|load)$/, '')
  return (
    <>
      <div className="library-note" role="status">
        {errors > 0
          ? `${errors} problem${errors === 1 ? '' : 's'} would stop this circuit solving. `
          : 'Nothing here stops the circuit solving. '}
        {repairs > 0
          ? 'The recommended fixes are ticked: untick any you would rather make by hand, then apply. This step is optional.'
          : 'There is nothing left to fix automatically.'}
        {built.applied > 0 && ` ${built.applied} applied so far.`}
      </div>
      <div className="pdf-check">
        <Scan reading={reading} hover={hover} onHover={onHover} />
        <ul className="pdf-fixes">
          {built.fixes.map((f) => (
            <li
              key={f.id}
              className={`${f.severity}${f.kind === 'note' ? ' note' : ''}`}
              onMouseEnter={() => onHover(f.nodeIds.length ? rowOf(f.nodeIds[0]) : null)}
            >
              <label className="prefs-radio">
                {f.apply ? (
                  <input type="checkbox" checked={chosen.has(f.id)} aria-label={f.title} onChange={() => onToggle(f.id)} />
                ) : (
                  <span className="pdf-fix-dot" aria-hidden="true">•</span>
                )}
                <span>
                  <b>{f.title}</b>
                  <span className="pdf-fix-detail">{f.detail}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

/** The ratings a kind has, as inputs. */
function Ratings({ item, onChange }: { item: ReviewItem; onChange: (patch: Partial<ReviewItem>) => void }) {
  const num = (key: 'kva' | 'kv' | 'kv2' | 'amps' | 'kw', label: string, unit: string, scale = 1) => (
    <label className="pdf-rating" key={key}>
      <input
        type="number"
        value={item[key] == null ? '' : +(item[key]! * scale).toPrecision(6)}
        placeholder={label}
        aria-label={`${label} of ${item.name}`}
        onChange={(e) => onChange({ [key]: e.target.value === '' ? undefined : Number(e.target.value) / scale })}
      />
      {unit}
    </label>
  )
  switch (item.kind) {
    case 'transformer':
      return <>{num('kva', 'kVA', 'kVA')}{num('kv', 'primary', 'V', 1000)}{num('kv2', 'secondary', 'V', 1000)}</>
    case 'breaker':
    case 'fuse':
    case 'switch':
    case 'transfer':
      return <>{num('amps', 'amps', 'A')}</>
    case 'generator':
      return <>{num('kw', 'kW', 'kW')}{num('kv', 'volts', 'V', 1000)}</>
    case 'feeder':
      return <>{num('kw', 'demand', 'kW')}</>
    case 'source':
      return <>{num('kv', 'volts', 'V', 1000)}</>
    case 'conductor': {
      const c = item.spec ? parseConductor(item.spec) : null
      return (
        <label className="pdf-rating pdf-spec">
          <input
            value={item.spec ?? ''}
            placeholder={'(4) #4/0, (1) #4 GROUND IN 2-1/2" CONDUIT'}
            aria-label={`Conductor note for keynote ${item.name}`}
            onChange={(e) => onChange({ spec: e.target.value })}
          />
          {c ? `${conductorLabel(c)} · ${c.ampacity} A` : item.spec ? 'size not recognised' : ''}
        </label>
      )
    }
    default:
      return null
  }
}

/** The page, with a box dragged out on it. */
function RegionPicker({
  canvas,
  region,
  onChange,
}: {
  canvas: HTMLCanvasElement
  region: Box | null
  onChange: (r: Box | null) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState('')
  const drag = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    let made = ''
    void canvasBlob(canvas).then((b) => {
      made = URL.createObjectURL(b)
      setUrl(made)
    })
    return () => {
      if (made) URL.revokeObjectURL(made)
    }
  }, [canvas])
  const at = (e: React.PointerEvent) => {
    const r = host.current!.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    }
  }
  return (
    <div className="pdf-page-scroll">
      <div
        ref={host}
        className="pdf-page"
        data-testid="pdf-region"
        style={{ aspectRatio: `${canvas.width} / ${canvas.height}` }}
        onPointerDown={(e) => {
          drag.current = at(e)
          ;(e.target as Element).setPointerCapture?.(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const p = at(e)
          const s = drag.current
          onChange({ x0: Math.min(s.x, p.x), y0: Math.min(s.y, p.y), x1: Math.max(s.x, p.x), y1: Math.max(s.y, p.y) })
        }}
        onPointerUp={() => {
          drag.current = null
          // A click, or a sliver: no region.
          if (region && (region.x1 - region.x0 < 0.03 || region.y1 - region.y0 < 0.03)) onChange(null)
        }}
      >
        {url && <img src={url} alt="The chosen page" draggable={false} />}
        {region && (
          <div
            className="pdf-region"
            style={{
              left: `${region.x0 * 100}%`,
              top: `${region.y0 * 100}%`,
              width: `${(region.x1 - region.x0) * 100}%`,
              height: `${(region.y1 - region.y0) * 100}%`,
            }}
          />
        )}
      </div>
    </div>
  )
}

const KIND_CLASS: Partial<Record<ItemKind, string>> = {
  bus: 'k-bus',
  transformer: 'k-xfmr',
  transfer: 'k-ats',
  generator: 'k-gen',
  source: 'k-gen',
  feeder: 'k-feeder',
  conductor: 'k-tag',
}

/** The scanned region with a box over everything that was read. */
function Scan({ reading, hover, onHover }: { reading: Reading; hover: string | null; onHover: (id: string | null) => void }) {
  const [url, setUrl] = useState('')
  const wrap = useRef<HTMLDivElement>(null)
  const { canvas, items } = reading
  useEffect(() => {
    let made = ''
    void canvasBlob(canvas).then((b) => {
      made = URL.createObjectURL(b)
      setUrl(made)
    })
    return () => {
      if (made) URL.revokeObjectURL(made)
    }
  }, [canvas])
  // Bring the hovered row's element into view on the scan.
  useEffect(() => {
    if (!hover) return
    wrap.current?.querySelector(`[data-item="${hover}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [hover])
  return (
    <div className="pdf-scan-scroll" ref={wrap}>
      <div className="pdf-scan" style={{ width: canvas.width / 2, aspectRatio: `${canvas.width} / ${canvas.height}` }}>
        {url && <img src={url} alt="The region that was read" draggable={false} />}
        {items.map((it) => {
          const pad = it.family === 'bus' ? 6 : 0
          return (
            <div
              key={it.id}
              data-item={it.id}
              className={`pdf-mark ${KIND_CLASS[it.kind] ?? 'k-dev'}${hover === it.id ? ' hover' : ''}${it.include ? '' : ' off'}${it.confidence < 0.7 ? ' doubt' : ''}`}
              title={`${KIND_LABELS[it.kind]} ${it.name}`}
              onMouseEnter={() => onHover(it.id)}
              style={{
                left: `${(it.box.x0 / canvas.width) * 100}%`,
                top: `calc(${(it.box.y0 / canvas.height) * 100}% - ${pad}px)`,
                width: `${((it.box.x1 - it.box.x0) / canvas.width) * 100}%`,
                height: `calc(${((it.box.y1 - it.box.y0) / canvas.height) * 100}% + ${pad * 2}px)`,
              }}
            />
          )
        })}
      </div>
    </div>
  )
}
