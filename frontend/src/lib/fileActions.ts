import { toCircuitJSON, useCircuitStore } from '../store/circuitStore'
import { useResultsStore, type OverlayMode } from '../store/resultsStore'
import { firstError, mergeRunIssues } from './issues'
import { reliabilityLegend } from './reliability'
import type { ReliabilityResult } from '../types/circuit'
import { useUiStore } from '../store/uiStore'
import { api, type ConvertFormat, type ImportResult } from './api'
import { diagramToSvg, imageFileName, legendFor, OVERLAY_LABELS, svgToPng, type SheetInfo } from './exportDiagram'
import { instanceHealth } from './instance'
import {
  canSaveInPlace,
  pickProjectFile,
  pickSaveTarget,
  projectFileName,
  writeTo,
  type FileHandle,
} from './fileSystem'
import { limitsOf } from './limits'
import { autoLayout } from './layout'
import { loadProject, newProjectId, saveProject } from './library'
import { withoutPreview } from './scenarios'
import { migrateCircuit } from './schema'
import { inLightTheme } from './theme'

/**
 * Everything the File menu (and the matching shortcuts) does, as plain
 * functions over the stores, so the menu bar, the toolbar and the keyboard
 * all run the same code.
 */

// A browser tab dies on JSON.parse of a few hundred MB long before the server
// ever sees the request, so the first size check has to happen here.
const MAX_PROJECT_BYTES = 32 * 1024 * 1024
const MAX_DSS_BYTES = 32 * 1024 * 1024

function tooBig(files: File[], limit: number): string | null {
  const total = files.reduce((n, f) => n + f.size, 0)
  if (total <= limit) return null
  const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `That is ${mb(total)}; the editor handles up to ${mb(limit)}.`
}

/** Today as YYYY-MM-DD in the user's own time zone; an ISO string would
 *  date an evening export tomorrow. */
export function localDate(): string {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export function downloadBlob(filename: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

export function download(filename: string, text: string, type = 'application/json') {
  downloadBlob(filename, new Blob([text], { type }))
}

/** Ask the browser for files. Resolves with none if the picker is dismissed
 *  (browsers that report a cancel) or never, which is harmless. */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.hidden = true
    input.addEventListener('change', () => {
      resolve(Array.from(input.files ?? []))
      input.remove()
    })
    input.addEventListener('cancel', () => {
      resolve([])
      input.remove()
    })
    document.body.appendChild(input)
    input.click()
  })
}

// What a file holds: never the temporary preview scenario.
const circuit = () => withoutPreview(toCircuitJSON(useCircuitStore.getState()))
const flash = (msg: string, kind?: 'error' | 'info', durationMs?: number) =>
  useResultsStore.getState().setFlash(msg, kind, durationMs)
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))
/** What the drawing calls an element, by node or edge id. */
const elementName = (id: string | null): string | null => {
  if (!id) return null
  const st = useCircuitStore.getState()
  const node = st.nodes.find((n) => n.id === id)
  const name = node ? node.data.params.name : st.edges.find((e) => e.id === id)?.data?.params.name
  return typeof name === 'string' && name ? name : null
}

/** True when it is fine to replace the circuit on screen. */
function mayDiscard(what: string): boolean {
  const st = useCircuitStore.getState()
  return !(st.nodes.length > 0 && st.dirty && !window.confirm(`Discard unsaved changes and ${what}?`))
}

function resetResults() {
  useResultsStore.setState({ result: null, stale: false, issues: [] })
}

/** Which file on disk (if any) Save to file writes back to. */
const linkFile = (h: FileHandle | null) => useUiStore.getState().setFileHandle(h)

export function fitView() {
  window.dispatchEvent(new CustomEvent('opendss:fit-view'))
}

/** Select-and-show: centre the one-line on an element. Waits a frame so a
 *  canvas that was just switched to has mounted. */
export function focusElement(detail: { nodeId?: string; edgeId?: string }) {
  requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('opendss:focus', { detail })))
}

export function newCircuit() {
  if (!mayDiscard('start a new circuit')) return
  const st = useCircuitStore.getState()
  st.clearAll()
  st.setName('my-circuit')
  useCircuitStore.setState({ dirty: false })
  useCircuitStore.temporal.getState().clear()
  resetResults()
  linkFile(null)
}

// --- the browser-local project library -------------------------------------

export async function writeProject(id: string, chosenName: string) {
  try {
    await saveProject(id, chosenName, circuit())
    useCircuitStore.setState({ projectId: id, name: chosenName, dirty: false })
    flash(`Saved "${chosenName}"`, 'info', 2500)
  } catch (err) {
    flash(
      `Could not save in this browser (${errText(err)}). ` +
        'Use File → Export → Project (.json) to keep a copy as a file.',
      'error', 8000)
  }
}

/** Save: silent once the circuit has a home; the first time, ask for a name. */
export function save() {
  const { projectId, name } = useCircuitStore.getState()
  if (projectId) void writeProject(projectId, name.trim() || 'circuit')
  else useUiStore.getState().openDialog('saveAs')
}

export function saveAsChosen(chosen: string) {
  const { projectId, name } = useCircuitStore.getState()
  void writeProject(projectId && chosen === name ? projectId : newProjectId(), chosen)
}

export async function openFromLibrary(id: string) {
  if (!mayDiscard('open the saved circuit')) return
  try {
    const found = await loadProject(id)
    if (!found) {
      flash('That circuit is no longer in the library.')
      return
    }
    const { circuit: c, warning } = migrateCircuit(found.circuit)
    useCircuitStore.getState().loadCircuit(c)
    useCircuitStore.setState({ projectId: id, dirty: false })
    resetResults()
    linkFile(null)
    useUiStore.getState().closeDialog()
    fitView()
    if (warning) flash(warning, 'info', 12000)
  } catch (err) {
    flash(`Could not open: ${errText(err)}`)
  }
}

export async function exportSaved(id: string) {
  const found = await loadProject(id)
  if (found) download(`${found.meta.name}.oneline.json`, JSON.stringify(found.circuit, null, 2))
}

// --- files ------------------------------------------------------------------

/** Open a .oneline.json from disk. Where the browser allows it the file
 *  stays linked, so Save to file writes back over it. */
export async function openProjectFile(file?: File) {
  let f = file
  let handle: FileHandle | null = null
  if (!f && canSaveInPlace()) {
    try {
      const picked = await pickProjectFile()
      if (!picked) return
      f = picked.file
      handle = picked.handle
    } catch (err) {
      flash(`Could not open project: ${errText(err)}`)
      return
    }
  }
  f ??= (await pickFiles('.json'))[0]
  if (!f) return
  if (!mayDiscard('open the file')) return
  const oversize = tooBig([f], MAX_PROJECT_BYTES)
  if (oversize) {
    flash(`Could not open project: ${oversize}`)
    return
  }
  try {
    const { circuit: c, warning } = migrateCircuit(JSON.parse(await f.text()))
    useCircuitStore.getState().loadCircuit(c)
    // A file from disk is not a library entry until it is saved.
    useCircuitStore.setState({ projectId: null, dirty: false })
    resetResults()
    linkFile(handle)
    useUiStore.getState().closeDialog()
    fitView()
    if (warning) flash(warning, 'info', 12000)
  } catch (err) {
    flash(`Could not open project: ${errText(err)}`)
  }
}

export async function openSample(id: string) {
  if (!mayDiscard('open the sample')) return
  try {
    const c = await api.sample(id)
    useCircuitStore.getState().loadCircuit(c)
    useCircuitStore.setState({ dirty: false, projectId: null })
    useCircuitStore.temporal.getState().clear()
    resetResults()
    linkFile(null)
    fitView()
  } catch (err) {
    flash(`Could not open sample: ${errText(err)}`)
  }
}

export async function importDss(fileList?: File[]) {
  const files = fileList ?? (await pickFiles('.dss,.txt,.csv,.dat', true))
  if (!files.length) return
  const oversize = tooBig(files, MAX_DSS_BYTES)
  if (oversize) {
    flash(`Could not import: ${oversize}`)
    return
  }
  try {
    const texts = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })))
    loadImported(await api.importDss(texts))
  } catch (err) {
    const msg = errText(err)
    let tip = ''
    if (/references other files|not found/i.test(msg)) {
      tip = '\nTip: in the file dialog, Ctrl+click to select the main .dss file ' +
        'together with every file it references (line codes, bus coordinates, redirects).'
    }
    flash(`Import failed: ${msg}${tip}`, 'error', 8000)
  }
}

/** A CIM RDF/XML or MultiSpeak network-model file onto the canvas. */
export async function importXml(kind: 'cim' | 'multispeak', fileList?: File[]) {
  const files = fileList ?? (await pickFiles('.xml,.rdf', true))
  if (!files.length) return
  const oversize = tooBig(files, MAX_DSS_BYTES)
  if (oversize) {
    flash(`Could not import: ${oversize}`)
    return
  }
  try {
    const texts = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })))
    loadImported(kind === 'cim' ? await api.importCim(texts) : await api.importMultispeak(texts))
  } catch (err) {
    flash(`Import failed: ${errText(err)}`, 'error', 8000)
  }
}

/** The circuit as a CIM100 RDF/XML document. */
export async function exportCim() {
  try {
    const res = await fetch('/api/export/cim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(circuit()),
    })
    if (!res.ok) throw new Error(`${res.status}`)
    download(`${useCircuitStore.getState().name || 'circuit'}.cim.xml`, await res.text(), 'application/rdf+xml')
  } catch (err) {
    flash(`CIM export failed: ${errText(err)}`)
  }
}

/** An imported circuit onto the canvas: laid out, loaded as a new
 *  document, and what the import had to say said once. */
export function loadImported({ circuit: imported, unsupported, passthrough, warnings }: ImportResult) {
  autoLayout(imported, { direction: direction() })
  useCircuitStore.getState().loadCircuit(imported)
  useCircuitStore.setState({ projectId: null })
  linkFile(null)
  fitView()
  const notes = [...(warnings ?? [])]
  if (passthrough?.length) {
    notes.push(`Kept ${passthrough.length} element${passthrough.length === 1 ? '' : 's'} the drawing does not ` +
      'show (see the Passthrough tab); they are exported again and solved when safe.')
  }
  if (unsupported.length) {
    const shown = unsupported.slice(0, 5)
    const more = unsupported.length - shown.length
    notes.push(`${unsupported.length} unsupported element(s) skipped: ` +
      shown.join(', ') + (more > 0 ? ` … and ${more} more` : ''))
  }
  if (notes.length) flash(notes.join('\n'), 'info', 8000)
}

/** File → Import from → CYME / Synergi: the files go to the converter
 *  plugin as they are (a Synergi model is an Access database). */
export async function importConverted(format: ConvertFormat) {
  const files = await pickFiles(format.extensions.join(','), format.maxFiles > 1)
  if (!files.length) return
  const oversize = tooBig(files, MAX_DSS_BYTES)
  if (oversize) {
    flash(`Could not import: ${oversize}`)
    return
  }
  try {
    const encoded = await Promise.all(files.map(async (f) => ({ name: f.name, data: toBase64(await f.arrayBuffer()) })))
    loadImported(await api.importConverted(format.key, encoded))
  } catch (err) {
    flash(`${format.label} import failed: ${errText(err)}`, 'error', 8000)
  }
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let bin = ''
  // In slices: one String.fromCharCode over megabytes overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

export function exportJson() {
  const { name } = useCircuitStore.getState()
  download(projectFileName(name), JSON.stringify(circuit(), null, 2))
  useCircuitStore.getState().markSaved()
}

/** Save to file: back over the linked file when there is one, otherwise
 *  (or with `choose`) wherever the user picks. Without the File System
 *  Access API this is a download. */
export async function saveToFile(choose = false) {
  if (!canSaveInPlace()) {
    exportJson()
    return
  }
  const { name } = useCircuitStore.getState()
  try {
    const current = useUiStore.getState().fileHandle
    const handle = (!choose && current) || (await pickSaveTarget(projectFileName(name)))
    if (!handle) return
    await writeTo(handle, JSON.stringify(circuit(), null, 2))
    linkFile(handle)
    useCircuitStore.getState().markSaved()
    flash(`Saved to ${handle.name}`, 'info', 2500)
  } catch (err) {
    flash(`Could not save the file: ${errText(err)}`, 'error', 8000)
  }
}

/** The .dss script of the drawing; with a scenario id, of that scenario
 *  fully resolved, and with null of the base case, whichever is open. */
export async function exportDss(scenarioId?: string | null) {
  const { name, scenarios } = useCircuitStore.getState()
  const doc = circuit()
  const chosen = scenarioId === undefined ? doc : { ...doc, activeScenario: scenarioId }
  const sc = scenarios.find((x) => x.id === chosen.activeScenario)
  const file = `${name || 'circuit'}${sc ? ` - ${sc.name.replace(/[\\/:*?"<>|]+/g, '-')}` : ''}.dss`
  try {
    download(file, await api.exportDss(chosen), 'text/plain')
  } catch (err) {
    flash(`Export failed: ${errText(err)}`)
  }
}

/** The drawing as SVG, with whatever overlay is on: a phasing map or a
 *  voltage plot is exactly what goes into a report. Selection is dropped
 *  first so no element carries the editor's blue outline, and the capture
 *  waits a frame for that to render. Null when there is no canvas. */
/** The reliability study for the current drawing, published to the store.
 *  Returns it, or null when it could not run (which has been said out loud). */
export async function runReliability(): Promise<ReliabilityResult | null> {
  try {
    const r = await api.reliability(circuit())
    const rs = useResultsStore.getState()
    rs.setReliability(r)
    rs.setIssues(mergeRunIssues(rs.issues, r.issues))
    if (!r.converged) {
      const why = firstError(r.issues)
      flash(why ? `Reliability study refused: ${why}` : 'Reliability study failed — check the problems list')
      return null
    }
    return r
  } catch (err) {
    flash(`Reliability study failed: ${errText(err)}`)
    return null
  }
}

/** The drawing as SVG. `bare` leaves off the caption and the corner title
 *  block: the drawing alone, for a sheet that has its own. */
export async function captureDiagram(opts: { bare?: boolean } = {}): Promise<string | null> {
  const pane = document.querySelector('.react-flow') as HTMLElement | null
  if (!pane) return null
  const { name, limits } = useCircuitStore.getState()
  useCircuitStore.getState().clearSelection()
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const rs = useResultsStore.getState()
  const label = OVERLAY_LABELS[rs.overlay]
  const unsolved = rs.overlay !== 'off' && rs.overlay !== 'phases' && (rs.stale || !rs.result)
  const drawing = label ? `${label} overlay${unsolved ? ' (not solved)' : ''}` : ''
  const caption = [name || 'circuit', drawing, localDate()].filter(Boolean).join(' · ')
  // On a sheet the caption's facts move into the title block.
  const study = useCircuitStore.getState().study
  const sheet: SheetInfo | undefined = study?.sheet && !opts.bare
    ? {
        title: study.title,
        caseName: study.caseName,
        engineer: study.engineer,
        company: study.company,
        circuit: name || 'circuit',
        drawing: drawing || 'One-line diagram',
        date: localDate(),
        software: await softwareLabel(),
      }
    : undefined
  // Exports go on white paper, so they are read off a light-theme drawing.
  // A sheet is a record of what is built: a colour key for an overlay that
  // has no results behind it would be a key to nothing.
  const legend = opts.bare && unsolved
    ? []
    : rs.overlay === 'reliability'
      ? reliabilityLegend(rs.reliability, (id, fallback) => elementName(id) ?? fallback)
      : legendFor(rs.overlay, limitsOf(limits))
  return inLightTheme(() => diagramToSvg(pane, { caption: sheet || opts.bare ? undefined : caption, legend, sheet }))
}

/** "OpenDSS Designer 0.7.0", or just the name when the server is not
 *  answering. */
export async function softwareLabel(): Promise<string> {
  const h = await instanceHealth()
  return h?.version ? `OpenDSS Designer ${h.version}` : 'OpenDSS Designer'
}

export async function exportImage(kind: 'svg' | 'png') {
  const { name } = useCircuitStore.getState()
  try {
    const svg = await captureDiagram()
    if (!svg) return
    const overlay = useResultsStore.getState().overlay
    if (kind === 'svg') {
      download(imageFileName(name, overlay, 'svg'), svg, 'image/svg+xml')
    } else {
      downloadBlob(imageFileName(name, overlay, 'png'), await svgToPng(svg))
    }
  } catch (err) {
    flash(`Export failed: ${errText(err)}`)
  }
}

// --- arrange and analysis ------------------------------------------------------

const direction = () => useUiStore.getState().layoutDirection

export function cleanUp() {
  const s = useCircuitStore.getState()
  if (!s.nodes.length) return
  const laidOut = toCircuitJSON(s)
  autoLayout(laidOut, { direction: direction() })
  s.applyLayout(laidOut)
  // The drawing changed shape; show all of it.
  fitView()
}

/** Arrange → Layered layout: the ELK engine, loaded on first use, which
 *  also routes every wire around the symbols. */
export async function elkCleanUp() {
  const s = useCircuitStore.getState()
  if (!s.nodes.length) return
  const laidOut = toCircuitJSON(s)
  try {
    const { elkLayout } = await import('./elkLayout')
    await elkLayout(laidOut, { direction: direction() })
  } catch (err) {
    flash(`Layout failed: ${errText(err)}`)
    return
  }
  useCircuitStore.getState().applyLayout(laidOut)
  fitView()
}

/** The fault and reliability studies run lazily when their overlay is
 *  first selected (results are cleared on any circuit change, so
 *  re-selecting re-runs them). */
/** Run the equipment duty screening (one fault-study solve) and keep it. */
export async function runDuty(): Promise<boolean> {
  try {
    const d = await api.duty(circuit())
    useResultsStore.getState().setDuty(d)
    if (!d.converged) flash('Duty screening: the fault study did not converge — check the problems list')
    return d.converged
  } catch (err) {
    flash(`Duty screening failed: ${errText(err)}`)
    return false
  }
}

export function chooseOverlay(mode: OverlayMode) {
  useResultsStore.getState().setOverlay(mode)
  if (mode === 'reliability' && !useResultsStore.getState().reliability) {
    void runReliability()
  }
  if (mode === 'duty' && !useResultsStore.getState().duty) void runDuty()
  if (mode === 'fault' && !useResultsStore.getState().fault) {
    void (async () => {
      try {
        const f = await api.faultStudy(circuit())
        useResultsStore.getState().setFault(f)
        if (!f.converged) flash('Fault study failed — check the problems list')
      } catch (err) {
        flash(`Fault study failed: ${errText(err)}`)
      }
    })()
  }
}
