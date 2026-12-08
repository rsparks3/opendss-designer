import { useEffect, useMemo, useRef, useState } from 'react'
import { pickFiles } from '../lib/fileActions'
import { DEFAULT_PAPER, defaultSheet, PAPER_SIZES } from '../lib/sheet'
import { exportSheet, renderSheet } from '../lib/sheetExport'
import { useCircuitStore } from '../store/circuitStore'
import { useResultsStore } from '../store/resultsStore'
import type { RevisionJSON, SheetJSON } from '../types/circuit'

/** A logo is drawn a couple of inches wide: more pixels than this only
 *  makes the project file bigger. */
const LOGO_MAX = 600

/** File → Export → Drawing sheet: the one-line on a titled sheet.
 *
 *  Everything in the title block is typed here and kept with the project,
 *  so the next issue of the sheet starts from the last. The preview is the
 *  sheet itself, redrawn as the fields change. */
export default function SheetDialog({ onClose }: { onClose: () => void }) {
  const saved = useCircuitStore((s) => s.sheet)
  const study = useCircuitStore((s) => s.study)
  const name = useCircuitStore((s) => s.name)
  const nodes = useCircuitStore((s) => s.nodes)
  const [sheet, setSheet] = useState<SheetJSON>(() => saved ?? defaultSheet(study, name))
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])

  const buses = useMemo(
    () =>
      nodes
        .filter((n) => n.type === 'busbar')
        .map((n) => ({ id: n.id, name: String(n.data.params.name ?? n.id) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [nodes],
  )

  // Redraw the preview a moment after the last keystroke.
  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      void renderSheet(sheet)
        .then((svg) => {
          if (live && svg) setPreview(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)
        })
        .catch((err) => live && setError(err instanceof Error ? err.message : String(err)))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [sheet])

  const set = (patch: Partial<SheetJSON>) => setSheet((s) => ({ ...s, ...patch }))
  const field = (key: keyof SheetJSON, label: string, placeholder = '') => (
    <label>
      {label}
      <input value={String(sheet[key] ?? '')} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  )
  const setRev = (i: number, patch: Partial<RevisionJSON>) =>
    set({ revisions: sheet.revisions.map((r, j) => (j === i ? { ...r, ...patch } : r)) })

  const chooseLogo = async () => {
    const [file] = await pickFiles('image/png,image/jpeg,image/svg+xml')
    if (!file) return
    try {
      set({ logo: await shrink(file) })
    } catch (err) {
      setError(`That image could not be read: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const keep = () => useCircuitStore.getState().setSheet(sheet)
  const out = async (kind: 'pdf' | 'svg' | 'png') => {
    setError('')
    setBusy(`Writing the ${kind.toUpperCase()}…`)
    try {
      keep()
      await exportSheet(sheet, kind)
    } catch (err) {
      setError(`The sheet could not be written: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-box wide sheet-dialog"
        role="dialog"
        aria-label="Drawing sheet"
        tabIndex={-1}
        ref={box}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="modal-title">Drawing sheet</div>
        <div className="library-note">
          The one-line as it is on the canvas now — overlay, notes and zones included — on a bordered sheet with a title
          block. Every entry is yours and blank ones print blank; there is no seal. Arrange the drawing first: the sheet
          fits it, it does not lay it out.
        </div>
        {error && <div className="modal-error" role="alert">{error}</div>}
        <div className="sheet-body">
          <div className="sheet-form">
            <fieldset className="prefs-group">
              <legend>Sheet</legend>
              <label>
                Paper
                <select value={PAPER_SIZES[sheet.paper] ? sheet.paper : DEFAULT_PAPER} onChange={(e) => set({ paper: e.target.value })}>
                  {Object.keys(PAPER_SIZES).map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              {field('sheetTitle', 'Sheet title', 'ELECTRICAL ONE-LINE DIAGRAM')}
              <div className="sheet-pair">
                {field('sheetNo', 'Sheet number', 'E-600')}
                {field('scale', 'Scale', 'NOT TO SCALE')}
              </div>
              {field('issue', 'Issue line', 'CURRENT BUILD — NOT FOR CONSTRUCTION')}
              <label className="prefs-radio">
                <input type="checkbox" checked={sheet.zones !== false} onChange={(e) => set({ zones: e.target.checked })} />
                Zone marks around the border
              </label>
            </fieldset>
            <fieldset className="prefs-group">
              <legend>Project</legend>
              {field('project', 'Facility or project')}
              <label>
                Address
                <textarea rows={2} value={sheet.projectAddress} onChange={(e) => set({ projectAddress: e.target.value })} />
              </label>
              <div className="sheet-pair">
                {field('projectNo', 'Job number')}
                {field('date', 'Date', 'today')}
              </div>
              <div className="sheet-pair three">
                {field('drawn', 'Drawn')}
                {field('checked', 'Checked')}
                {field('approved', 'Approved')}
              </div>
            </fieldset>
            <fieldset className="prefs-group">
              <legend>Prepared by</legend>
              {field('firm', 'Organisation')}
              <label>
                Address and contact
                <textarea rows={2} value={sheet.firmAddress} onChange={(e) => set({ firmAddress: e.target.value })} />
              </label>
              <div className="pdf-row">
                <button type="button" onClick={() => void chooseLogo()}>{sheet.logo ? 'Change logo…' : 'Add a logo…'}</button>
                {sheet.logo && <button type="button" onClick={() => set({ logo: null })}>Remove logo</button>}
              </div>
            </fieldset>
            <fieldset className="prefs-group">
              <legend>Revisions</legend>
              {sheet.revisions.map((r, i) => (
                <div className="sheet-rev" key={i}>
                  <input value={r.no} aria-label={`Revision ${i + 1} number`} placeholder="No." onChange={(e) => setRev(i, { no: e.target.value })} />
                  <input value={r.description} aria-label={`Revision ${i + 1} issue`} placeholder="Issue" onChange={(e) => setRev(i, { description: e.target.value })} />
                  <input value={r.date} aria-label={`Revision ${i + 1} date`} placeholder="Date" onChange={(e) => setRev(i, { date: e.target.value })} />
                  <button type="button" aria-label={`Remove revision ${i + 1}`} onClick={() => set({ revisions: sheet.revisions.filter((_, j) => j !== i) })}>×</button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => set({ revisions: [...sheet.revisions, { no: String(sheet.revisions.length + 1), description: '', date: '' }] })}
              >
                Add a revision
              </button>
            </fieldset>
            <fieldset className="prefs-group">
              <legend>On the sheet</legend>
              <label>
                Notes, one per line (numbered as printed)
                <textarea
                  rows={5}
                  value={sheet.notes}
                  placeholder={'(4) #4, (1) #8 GROUND IN 1-1/4" CONDUIT.'}
                  onChange={(e) => set({ notes: e.target.value })}
                />
              </label>
              <label>
                Schedule of the devices on
                <select value={sheet.scheduleBus ?? ''} onChange={(e) => set({ scheduleBus: e.target.value || null })}>
                  <option value="">no schedule</option>
                  {buses.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </label>
            </fieldset>
          </div>
          <div className="sheet-preview">
            {preview ? <img src={preview} alt="Preview of the sheet" /> : <div className="pdf-busy">Drawing the sheet…</div>}
          </div>
        </div>
        {busy && <div className="pdf-busy" role="status">{busy}</div>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Close</button>
          <button
            type="button"
            onClick={() => {
              keep()
              useResultsStore.getState().setFlash('Sheet settings kept with the project.', 'info')
            }}
          >
            Keep settings
          </button>
          <button type="button" disabled={!!busy} onClick={() => void out('svg')}>SVG</button>
          <button type="button" disabled={!!busy} onClick={() => void out('png')}>PNG</button>
          <button type="button" className="modal-primary" disabled={!!busy} onClick={() => void out('pdf')}>
            Download PDF
          </button>
        </div>
      </div>
    </div>
  )
}

/** An image as a PNG data URI no larger than a title block needs. */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('not an image the browser can draw'))
      img.src = url
    })
    const k = Math.min(1, LOGO_MAX / Math.max(img.width, img.height, 1))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.width * k))
    canvas.height = Math.max(1, Math.round(img.height * k))
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}
