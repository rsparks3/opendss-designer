import { deleteUnderlayImage } from './underlay'
import type { ConvertFormats, SampleMeta } from './api'
import {
  chooseOverlay,
  cleanUp,
  elkCleanUp,
  exportCim,
  exportDss,
  exportImage,
  importXml,
  fitView,
  importConverted,
  importDss,
  newCircuit,
  openProjectFile,
  openSample,
  save,
  saveToFile,
} from './fileActions'
import { canSaveInPlace } from './fileSystem'
import { renderedEdgePoints } from './edgeGeometry'
import { align, distribute, type Alignment, type Axis, type Box } from './arrange'
import { hasElements, NODE_SIZE } from './defaults'
import type { AppNode } from '../store/circuitStore'
import { runSolve } from './solve'
import { runBatch } from './batch'
import { exportResultsToGis } from './resultsGis'
import { DEFAULT_HC_OPTIONS, runHostingCapacity } from './hostingCapacity'
import { levelNamed, listed } from './scenarios'
import { redo, undo, useCircuitStore } from '../store/circuitStore'
import { signalStruggle } from '../store/hintStore'
import { useResultsStore, type OverlayMode } from '../store/resultsStore'
import { useUiStore } from '../store/uiStore'

/**
 * The menu bar, as data. Each menu is rebuilt from the stores whenever it
 * opens, so enabled and checked states are always current; `MenuBar` only
 * draws what this returns.
 */

export type MenuEntry =
  | {
      kind: 'item'
      label: string
      /** Binding as written in SHORTCUTS ("Mod+S"); printed beside the item. */
      keys?: string
      /** Grey text on the right, where a shortcut would go. */
      hint?: string
      run: () => void
      disabled?: boolean
      /** Present for toggles (checkbox) and choices (radio). */
      checked?: boolean
      radio?: boolean
      title?: string
    }
  | { kind: 'sep' }
  | { kind: 'sub'; label: string; items: MenuEntry[]; disabled?: boolean }

export interface Menu {
  label: string
  items: MenuEntry[]
}

/** What the menus need that only lives inside React Flow's context. */
export interface CanvasOps {
  zoomIn: () => void
  zoomOut: () => void
  deleteSelection: () => void
}

export const DOCS_URL = 'https://opendssdesigner-docs.ryanmsparks.com'
export const ISSUES_URL = 'https://github.com/rsparks3/opendss-designer/issues'

const item = (
  label: string,
  run: () => void,
  more: Partial<Extract<MenuEntry, { kind: 'item' }>> = {},
): MenuEntry => ({ kind: 'item', label, run, ...more })
const sep: MenuEntry = { kind: 'sep' }

export const OVERLAY_CHOICES: { mode: OverlayMode; label: string; title?: string }[] = [
  { mode: 'voltage', label: 'Voltages' },
  { mode: 'loading', label: 'Loading' },
  { mode: 'power', label: 'Power' },
  { mode: 'fault', label: 'Fault', title: 'Short-circuit study: prospective fault current at each bus' },
  {
    mode: 'reliability',
    label: 'Reliability',
    title: 'Reliability study: SAIFI, SAIDI and CAIDI from the fault rates, with every element coloured by the protection section it is in',
  },
  {
    mode: 'phases',
    label: 'Phases',
    title: 'Colour lines by the phases they carry and buses by the phases that reach them (no solve needed)',
  },
  {
    mode: 'priority',
    label: 'Priority',
    title: 'Loads coloured by priority, and each bus by the highest priority it would drop (no solve needed)',
  },
  {
    mode: 'islands',
    label: 'Islands',
    title: 'Each part of the circuit a source holds in its own colour, what no source reaches in grey; after a solve, a card per island (no solve needed for the colours)',
  },
  { mode: 'compare', label: 'Compare', title: 'Change from the pinned baseline: bus voltage in pu, element loading in points' },
  { mode: 'hosting', label: 'Hosting', title: 'Hosting capacity at every bus from the last run (Hosting tab)' },
  { mode: 'duty', label: 'Duty', title: 'Equipment duty screening: every device and busbar against the fault current at its terminals (a screening check, not an ANSI C37 / IEC 60909 duty study)' },
  { mode: 'off', label: 'Off' },
]

export function selectAll() {
  const s = useCircuitStore.getState()
  s.selectMany({ nodeIds: s.nodes.map((n) => n.id), edgeIds: s.edges.map((e) => e.id) })
}

export function cutSelection(ops: CanvasOps) {
  if (useCircuitStore.getState().copySelection()) ops.deleteSelection()
}

export function copySelection() {
  const n = useCircuitStore.getState().copySelection()
  if (n) useResultsStore.getState().setFlash(`Copied ${n} element${n > 1 ? 's' : ''}`, 'info', 1500)
}

/** Snapshot solve, when one is allowed. */
export function solveNow() {
  const rs = useResultsStore.getState()
  if (rs.solving || rs.tsRunning || rs.analysisMode === 'timeseries') return
  if (rs.issues.some((i) => i.severity === 'error')) {
    signalStruggle('solve-blocked')
    return
  }
  void runSolve()
}

export function toggleAutoSolve() {
  const rs = useResultsStore.getState()
  const next = !rs.autoSolve
  rs.setAutoSolve(next)
  if (next && !rs.issues.some((i) => i.severity === 'error')) void runSolve()
}

/** A node's box on the canvas: its measured size where React Flow has
 *  measured it, the default size where it has not. */
function boxOf(n: AppNode): Box {
  const d = NODE_SIZE[n.type as keyof typeof NODE_SIZE] ?? { w: 40, h: 60 }
  return {
    id: n.id,
    x: n.position.x,
    y: n.position.y,
    w: n.measured?.width ?? (n.width as number | undefined) ?? d.w,
    h: n.measured?.height ?? (n.height as number | undefined) ?? d.h,
  }
}

export function alignSelection(how: Alignment) {
  const s = useCircuitStore.getState()
  s.moveNodes(align(s.nodes.filter((n) => n.selected).map(boxOf), how))
}

export function distributeSelection(axis: Axis) {
  const s = useCircuitStore.getState()
  s.moveNodes(distribute(s.nodes.filter((n) => n.selected).map(boxOf), axis))
}

export function flipSelection(axis: Axis) {
  const s = useCircuitStore.getState()
  s.flipNodes(s.nodes.filter((n) => n.selected).map((n) => n.id), axis)
}

/** File → Import from: other tools' formats through the converter plugin,
 *  or, without it, one entry that says how to get it. A hosted instance may
 *  list the formats but withhold them from this plan; they stay on the menu
 *  so the feature is visible, and say which plan has it when clicked. */
function importFrom(convert: ConvertFormats | null): MenuEntry[] {
  if (convert?.available) {
    const locked = convert.locked
      ? (convert.reason ?? 'CYME and Synergi import is not included in your plan.')
      : null
    return convert.formats.map((f) =>
      item(
        `${f.label}…`,
        () => {
          if (locked) useResultsStore.getState().setFlash(locked, 'info', 10000)
          else void importConverted(f)
        },
        locked ? { title: locked, hint: 'Locked' } : { title: f.help },
      ))
  }
  return [
    item('CYME, Synergi…', () => {
      useResultsStore.getState().setFlash(
        convert?.install ?? 'The converter plugin could not be reached.', 'info', 10000)
    }, { title: 'Needs the opendss-designer-convert plugin' }),
  ]
}

export function buildMenus(ops: CanvasOps, samples: SampleMeta[], convert: ConvertFormats | null = null): Menu[] {
  const cs = useCircuitStore.getState()
  const rs = useResultsStore.getState()
  const ui = useUiStore.getState()
  // Nothing to solve or export; notes alone are only drawing.
  const empty = !hasElements(cs.nodes)
  const blank = cs.nodes.length === 0
  const selNodes = cs.nodes.filter((n) => n.selected)
  const selEdges = cs.edges.filter((e) => e.selected)
  const nothingSelected = selNodes.length + selEdges.length === 0
  const past = useCircuitStore.temporal.getState().pastStates.length
  const future = useCircuitStore.temporal.getState().futureStates.length
  const tsMode = rs.analysisMode === 'timeseries'
  const hasErrors = rs.issues.some((i) => i.severity === 'error')
  const bent = selEdges.filter((e) => e.data?.waypoints?.length)
  const selLines = selEdges.filter((e) => e.type === 'line')
  const inPlace = canSaveInPlace()

  const file: Menu = {
    label: 'File',
    items: [
      item('New', newCircuit, { title: 'Start a new empty circuit' }),
      item('Open…', () => ui.openDialog('library'), {
        keys: 'Mod+O',
        title: 'Open a circuit saved in this browser',
      }),
      item('Open file…', () => void openProjectFile(), {
        keys: 'Mod+Shift+O',
        title: 'Open a .oneline.json project file from disk',
      }),
      {
        kind: 'sub',
        label: 'Samples',
        disabled: samples.length === 0,
        items: samples.map((s) =>
          item(s.name, () => void openSample(s.id), { title: s.description, hint: `${s.nodes} elements` }),
        ),
      },
      item('Import .dss…', () => void importDss(), {
        title: 'Import OpenDSS .dss file(s) — select the main file plus anything it references (line codes, BusCoords csv)',
      }),
      {
        kind: 'sub',
        label: 'Import from',
        items: [
          item('One-line from a PDF…', () => ui.openDialog('pdfImport'), {
            title: 'Read a one-line diagram off a page of a drawing set, scanned or not, or lay the page behind the canvas to trace',
          }),
          item('GIS layers or CSV tables…', () => ui.openDialog('gis'), {
            title: 'Shapefiles, GeoJSON or CSV: map each layer to an element class and its columns to properties',
          }),
          item('CIM (IEC 61968-13 RDF/XML)…', () => void importXml('cim'), {
            title: 'A CIM100 / CDPSM document: lines, transformers, switches, loads, capacitors, DER, coordinates',
          }),
          item('MultiSpeak network model…', () => void importXml('multispeak'), {
            title: 'The co-op GIS exchange: sections, transformers, devices, capacitors, meters',
          }),
          sep,
          ...importFrom(convert),
        ],
      },
      sep,
      item('Save', save, { keys: 'Mod+S', title: 'Save to this browser' }),
      item('Save as…', () => ui.openDialog('saveAs'), { keys: 'Mod+Shift+S' }),
      item('Save to file', () => void saveToFile(), {
        keys: 'Mod+Alt+S',
        title: ui.fileHandle
          ? `Write over ${ui.fileHandle.name}`
          : inPlace
            ? 'Save as a .oneline.json file; later saves write back to the same file'
            : 'Download as a .oneline.json file',
      }),
      ...(inPlace
        ? [item('Save to file as…', () => void saveToFile(true), { title: 'Save as a different .oneline.json file' })]
        : []),
      sep,
      item('Project properties…', () => ui.openDialog('project'), {
        title: 'Study title block and the abnormal-condition limits',
      }),
      {
        kind: 'sub',
        label: 'Export',
        items: [
          item('CIM (RDF/XML)', () => void exportCim(), { title: 'The circuit as a CIM100 document for a CIM tool', disabled: empty }),
          {
            kind: 'sub',
            label: 'Results to GIS',
            items: [
              item('GeoJSON', () => void exportResultsToGis('geojson'), { title: 'Buses as points and lines along their routes, with voltage, loading, hosting capacity and reliability' }),
              item('CSV', () => void exportResultsToGis('csv')),
              item('KML', () => void exportResultsToGis('kml'), { title: 'For Google Earth; expects WGS84 coordinates' }),
            ],
          },
          item('Study report…', () => ui.openDialog('report'), {
            keys: 'Mod+Shift+E',
            title: 'A PDF or Excel report of the load flow, short circuit and protection studies, with the one-line',
            disabled: empty,
          }),
          sep,
          item('OpenDSS (.dss)', () => void exportDss(), {
            title: 'A runnable OpenDSS script of what is open (the base case or the open scenario)',
            disabled: empty,
          }),
          ...(listed(cs.scenarios).length
            ? [{
                kind: 'sub' as const,
                label: 'OpenDSS (.dss) of…',
                disabled: empty,
                items: [
                  item('Base case', () => void exportDss(null), { title: 'The circuit with no scenario applied' }),
                  ...listed(cs.scenarios).map((sc) =>
                    item(sc.name, () => void exportDss(sc.id), {
                      title: 'A runnable OpenDSS script of this scenario, fully resolved',
                      checked: cs.activeScenario === sc.id,
                    })),
                ],
              }]
            : []),
          sep,
          item('Drawing sheet (PDF)…', () => ui.openDialog('sheet'), {
            title: 'The one-line on a titled sheet: paper size, border, title block, notes and a panel schedule',
            disabled: blank,
          }),
          item('Image (SVG)', () => void exportImage('svg'), {
            title: 'An editable vector drawing, with the active overlay and a legend',
            disabled: blank,
          }),
          item('Image (PNG)', () => void exportImage('png'), {
            title: 'A 2× bitmap, with the active overlay and a legend',
            disabled: blank,
          }),
        ],
      },
    ],
  }

  const edit: Menu = {
    label: 'Edit',
    items: [
      item('Undo', () => undo(), { keys: 'Mod+Z', disabled: past === 0 }),
      item('Redo', () => redo(), { keys: 'Mod+Y', disabled: future === 0 }),
      sep,
      item('Cut', () => cutSelection(ops), { keys: 'Mod+X', disabled: selNodes.length === 0 }),
      item('Copy', copySelection, { keys: 'Mod+C', disabled: selNodes.length === 0 }),
      item('Paste', () => cs.pasteClipboard(), { keys: 'Mod+V' }),
      item('Duplicate', () => cs.duplicateSelection(), { keys: 'Mod+D', disabled: selNodes.length === 0 }),
      item('Delete', ops.deleteSelection, { keys: 'Delete', disabled: nothingSelected }),
      sep,
      item('Select all', selectAll, { keys: 'Mod+A', disabled: blank }),
      item('Select none', () => cs.clearSelection(), { keys: 'Mod+Shift+A', disabled: nothingSelected }),
      sep,
      item('Find…', () => ui.openDialog('find'), { keys: 'Mod+F', disabled: blank }),
      sep,
      item('Add note', () => cs.setPlacement('note'), {
        keys: 'N',
        title: 'Click the drawing where a text note should go; right-click an element to point a note at it',
      }),
      item('Add zone', () => cs.setPlacement('zone'), {
        keys: 'Z',
        title: 'Drag out a labelled rectangle behind a group of elements: a substation, a feeder, an area',
      }),
    ],
  }

  const view: Menu = {
    label: 'View',
    items: [
      item('One-line', () => ui.setView('schematic'), { radio: true, checked: ui.view === 'schematic' }),
      item('Map', () => ui.setView('geographic'), {
        radio: true,
        checked: ui.view === 'geographic',
        title: 'The circuit on a map, at its bus coordinates',
      }),
      item('DSS', () => ui.setView('script'), {
        radio: true,
        checked: ui.view === 'script',
        title: 'The OpenDSS script the drawing compiles to (read-only)',
      }),
      item('Map wizard…', () => ui.setMapWizard(true), {
        title: 'Put the circuit on a map: find the site, lay it out, place elements by clicking, check line lengths',
      }),
      ...(cs.underlay
        ? [
            {
              kind: 'sub' as const,
              label: 'Underlay',
              items: [
                item('Show', () => cs.setUnderlay({ ...cs.underlay!, visible: !cs.underlay!.visible }), {
                  checked: cs.underlay.visible,
                  title: `The scan behind the drawing (${cs.underlay.name})`,
                }),
                item('Move and resize…', () => {
                  cs.setUnderlay({ ...cs.underlay!, visible: true })
                  ui.setUnderlayEdit(true)
                }, { title: 'Drag the scan about and resize it by a corner, to line it up with the drawing' }),
                sep,
                ...([15, 30, 50, 80] as const).map((pct) =>
                  item(`${pct} %`, () => cs.setUnderlay({ ...cs.underlay!, opacity: pct / 100, visible: true }), {
                    radio: true,
                    checked: Math.round(cs.underlay!.opacity * 100) === pct,
                  }),
                ),
                sep,
                item('Remove', () => {
                  void deleteUnderlayImage(cs.underlay!.id)
                  ui.setUnderlayEdit(false)
                  cs.setUnderlay(null)
                }, { title: 'Take the scan off the drawing; the elements stay' }),
              ],
            },
          ]
        : []),
      sep,
      item('Zoom in', ops.zoomIn, { keys: 'Mod+=' }),
      item('Zoom out', ops.zoomOut, { keys: 'Mod+-' }),
      item('Fit', fitView, { keys: 'Mod+Shift+H' }),
      sep,
      item('Grid', () => ui.setShowGrid(!ui.showGrid), { checked: ui.showGrid }),
      item('Snap to grid', () => ui.setSnapToGrid(!ui.snapToGrid), { checked: ui.snapToGrid }),
      sep,
      item('Components', () => ui.togglePanel('palette2'), { checked: ui.panelOpen.palette2 }),
      item('Properties', () => ui.togglePanel('properties'), { checked: ui.panelOpen.properties }),
      item('Bottom panel', () => ui.togglePanel('bottom'), { checked: ui.panelOpen.bottom }),
      sep,
      {
        kind: 'sub',
        label: 'Theme',
        items: (
          [
            ['light', 'Light'],
            ['dark', 'Dark'],
            ['system', 'Same as the system'],
          ] as const
        ).map(([pref, label]) =>
          item(label, () => ui.setThemePref(pref), { radio: true, checked: ui.themePref === pref }),
        ),
      },
      item('Preferences…', () => ui.openDialog('prefs'), { title: 'Theme and the Phases overlay colours' }),
    ],
  }

  const arrange: Menu = {
    label: 'Arrange',
    items: [
      item('Clean up layout', cleanUp, {
        keys: 'Mod+Shift+L',
        disabled: empty,
        title: 'Redraw the whole circuit as a tree: loads in a row beneath their bus, buses sized to fit, nothing overlapping. Undo restores the old arrangement.',
      }),
      item('Layered layout with routed wires', () => void elkCleanUp(), {
        disabled: empty,
        title: 'Redraw with the ELK layered engine, which also routes every line around the symbols in right angles. Loads the engine on first use.',
      }),
      {
        kind: 'sub',
        label: 'Layout direction',
        items: [
          item('Top to bottom', () => ui.setLayoutDirection('TB'), {
            radio: true,
            checked: ui.layoutDirection === 'TB',
          }),
          item('Left to right', () => ui.setLayoutDirection('LR'), {
            radio: true,
            checked: ui.layoutDirection === 'LR',
            title: 'For long rural feeders: power runs across the page, series devices on their side',
          }),
        ],
      },
      sep,
      {
        kind: 'sub',
        label: 'Align',
        disabled: selNodes.length < 2,
        items: (
          [
            ['left', 'Left edges'],
            ['center', 'Centres'],
            ['right', 'Right edges'],
            ['top', 'Tops'],
            ['middle', 'Middles'],
            ['bottom', 'Bottoms'],
          ] as const
        ).flatMap(([how, label], i) => [
          ...(i === 3 ? [sep] : []),
          item(label, () => alignSelection(how)),
        ]),
      },
      {
        kind: 'sub',
        label: 'Distribute',
        disabled: selNodes.length < 3,
        items: [
          item('Horizontally', () => distributeSelection('horizontal'), { title: 'Equal gaps left to right' }),
          item('Vertically', () => distributeSelection('vertical'), { title: 'Equal gaps top to bottom' }),
        ],
      },
      sep,
      item('Rotate 90°', () => cs.rotateSelection(), { keys: 'R', disabled: selNodes.length === 0 }),
      item('Flip horizontally', () => flipSelection('horizontal'), {
        keys: 'Shift+H',
        disabled: selNodes.length === 0,
      }),
      item('Flip vertically', () => flipSelection('vertical'), {
        keys: 'Shift+V',
        disabled: selNodes.length === 0,
      }),
      item('Split line', () => cs.splitLine(selLines[0].id, null, renderedEdgePoints(selLines[0].id)), {
        disabled: selLines.length !== 1 || selNodes.length > 0,
        title: 'Put a new bus halfway along the selected line (right-click a line to split it at a point)',
      }),
      item('Straighten', () => bent.forEach((e) => cs.setEdgeWaypoints(e.id, [])), {
        disabled: bent.length === 0,
        title: 'Remove the routing points from the selected wires and lines',
      }),
    ],
  }

  const analysis: Menu = {
    label: 'Analysis',
    items: [
      item('Snapshot', () => rs.setAnalysisMode('snapshot'), {
        radio: true,
        checked: !tsMode,
        title: 'Solve the base case on demand (or automatically)',
      }),
      item('Time series', () => rs.setAnalysisMode('timeseries'), {
        radio: true,
        checked: tsMode,
        title: 'Run daily/yearly simulations and scrub through the results',
      }),
      sep,
      item('Solve', solveNow, {
        keys: 'F5',
        disabled: tsMode || hasErrors || rs.solving || rs.tsRunning || empty,
      }),
      item('Auto-solve', toggleAutoSolve, { checked: rs.autoSolve && !tsMode, disabled: tsMode }),
      sep,
      {
        kind: 'sub',
        label: 'Load level',
        items: [
          item('Rated', () => cs.setActiveLevel(null), { radio: true, checked: cs.activeLevel === null }),
          ...(cs.loadLevels ?? []).map((l) =>
            item(l.name, () => cs.setActiveLevel(l.name), {
              radio: true,
              checked: cs.activeLevel === l.name,
              hint: `×${l.loadmult}${l.rating === 'emergency' ? ' emerg.' : ''}`,
            }),
          ),
          sep,
          item('Edit load levels…', () => ui.openDialog('project')),
        ],
      },
      {
        kind: 'sub',
        label: 'Scenario',
        items: [
          item('Base case', () => cs.activateScenario(null), { radio: true, checked: cs.activeScenario === null }),
          ...listed(cs.scenarios).map((sc) =>
            item(sc.name, () => cs.activateScenario(sc.id), { radio: true, checked: cs.activeScenario === sc.id }),
          ),
          sep,
          item('New scenario', () => cs.addScenario(`Alternative ${listed(cs.scenarios).length + 1}`), { disabled: empty }),
        ],
      },
      item('Pin solve as baseline', () => rs.pinBaseline(
        `${cs.activeScenario ? cs.scenarios.find((s) => s.id === cs.activeScenario)?.name ?? cs.activeScenario : 'Base case'} at ${levelNamed(cs.loadLevels, cs.activeLevel).name}`,
      ), {
        disabled: !rs.result?.converged || rs.stale,
        title: 'Keep this solve as the "before" for the Compare overlay and tab',
      }),
      item('Run every scenario at every load level', () => void runBatch(), {
        disabled: empty || rs.batchRunning,
        title: 'A background batch; results land in the Scenarios tab',
      }),
      item('Utility outage', () => {
        if (!cs.addUtilityOutageScenario()) {
          useResultsStore.getState().setFlash('Add a generator first: with the utility gone, nothing else carries load.')
          return
        }
        rs.setOverlay('islands')
      }, {
        disabled: empty,
        title: 'A scenario with the utility out of service and every generator isochronous, opened with the Islands overlay on',
      }),
      item('Screen a DER interconnection…', () => ui.openScreening(null), {
        disabled: empty || hasErrors,
        title: 'One DER application at a point of common coupling through the SGIP / IEEE 1547 screens',
      }),
      item('Allocate loads from meter data…', () => ui.openDialog('allocate'), {
        disabled: empty,
        title: 'Billing kWh, demand kW or AMI intervals matched to the loads; optionally scaled to the metered feeder head',
      }),
      item('Adoption scenario…', () => ui.openDialog('adoption'), {
        disabled: empty,
        title: 'EV chargers, heat pumps or rooftop PV drawn at random among the loads, as scenarios to batch-solve',
      }),
      item('Hosting capacity (default criteria)', () => void runHostingCapacity(DEFAULT_HC_OPTIONS), {
        disabled: empty || rs.hcRunning || hasErrors,
        title: 'DER hosting capacity at every three-phase bus with the default criteria; the Hosting tab has the options',
      }),
      sep,
      {
        kind: 'sub',
        label: 'Overlay',
        items: OVERLAY_CHOICES.map((o) =>
          item(o.label, () => chooseOverlay(o.mode), { radio: true, checked: rs.overlay === o.mode, title: o.title }),
        ),
      },
    ],
  }

  const help: Menu = {
    label: 'Help',
    items: [
      item('Keyboard shortcuts', () => ui.openDialog('shortcuts'), { keys: '?' }),
      item('Documentation', () => window.open(DOCS_URL, '_blank', 'noopener')),
      item('Report an issue', () => window.open(ISSUES_URL, '_blank', 'noopener')),
      sep,
      item('About OpenDSS Designer', () => ui.openDialog('about')),
    ],
  }

  return [file, edit, view, arrange, analysis, help]
}
