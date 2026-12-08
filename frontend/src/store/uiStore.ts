import { create } from 'zustand'
import type { FileHandle } from '../lib/fileSystem'
import type { LayoutDirection } from '../lib/layout'
import {
  applyPhasePalette,
  applyTheme,
  resolveTheme,
  watchSystemTheme,
  type PhasePalette,
  type Theme,
  type ThemePref,
} from '../lib/theme'

/**
 * Editor chrome state that the menu bar, the toolbar and the panels all need
 * to reach: which dialog is up, which panels are showing, and the view
 * preferences. None of it is part of the circuit, so none of it is undoable
 * or saved with a project; the preferences persist per browser.
 */

export type Dialog = 'saveAs' | 'library' | 'shortcuts' | 'about' | 'find' | 'prefs' | 'project' | 'report' | 'gis' | 'screen' | 'allocate' | 'zoneAllocate' | 'adoption' | 'sizing' | 'pdfImport' | 'sheet' | null

/** Panels the View menu can show and hide. Keys match SidePanel storage keys. */
export type PanelKey = 'palette2' | 'properties' | 'bottom'

export type View = 'schematic' | 'geographic' | 'script'

interface UiState {
  dialog: Dialog
  openDialog: (d: Dialog) => void
  closeDialog: () => void
  /** The node the screening dialog was opened on (its bus is preselected). */
  screenTarget: string | null
  openScreening: (nodeId: string | null) => void
  /** The element whose downstream island the sizing dialog sizes for. */
  sizingTarget: string | null
  openSizing: (nodeId: string) => void
  /** The device whose chain the TCC plot shows (Plot TCC on its right-click); null = every device. */
  tccFocus: string | null
  /** Bumped by Plot TCC so the Graph tab opens on the time-current plot. */
  tccSignal: number
  plotTcc: (nodeId: string | null) => void

  panelOpen: Record<PanelKey, boolean>
  setPanelOpen: (key: PanelKey, open: boolean) => void
  togglePanel: (key: PanelKey) => void

  /** The file on disk this circuit was opened from or last saved to, where
   *  the browser can write it in place. Not persisted: a handle only lives
   *  as long as the page. */
  fileHandle: FileHandle | null
  setFileHandle: (h: FileHandle | null) => void

  /** A wire is being drawn or moved: every terminal is a possible home. */
  routing: boolean
  setRouting: (v: boolean) => void

  /** The one-line, the circuit on a map at its coordinates, or the
   *  OpenDSS script it compiles to. */
  view: View
  setView: (v: View) => void
  /** The map wizard (Map view side panel): where the site is, and what a
   *  click on the map does while it is open -- drop the site marker, or
   *  place one element. */
  /** The scan behind the one-line is being moved and resized: it takes the
   *  pointer, and the drawing over it does not. */
  underlayEdit: boolean
  setUnderlayEdit: (on: boolean) => void
  mapWizard: boolean
  setMapWizard: (open: boolean) => void
  mapTool: { kind: 'anchor' } | { kind: 'place'; id: string } | null
  setMapTool: (t: { kind: 'anchor' } | { kind: 'place'; id: string } | null) => void
  mapAnchor: { lon: number; lat: number } | null
  setMapAnchor: (a: { lon: number; lat: number } | null) => void
  /** The map's background: OpenStreetMap, an XYZ tile URL of the user's
   *  own (satellite, a utility's tile server), or none. */
  basemap: 'osm' | 'custom' | 'none'
  basemapUrl: string
  setBasemap: (b: 'osm' | 'custom' | 'none', url?: string) => void

  showGrid: boolean
  snapToGrid: boolean
  setShowGrid: (v: boolean) => void
  setSnapToGrid: (v: boolean) => void

  /** What the user chose, and what that works out to right now. */
  themePref: ThemePref
  theme: Theme
  setThemePref: (p: ThemePref) => void
  /** Which way Clean up (and import) lay a circuit out. */
  layoutDirection: LayoutDirection
  setLayoutDirection: (d: LayoutDirection) => void
  /** Phase colours the user picked; anything missing uses the theme's. */
  phasePalette: PhasePalette
  setPhasePalette: (p: PhasePalette) => void
  /** The note whose text is being typed on the canvas, if any. */
  editingNote: string | null
  setEditingNote: (id: string | null) => void
  /** Trace to source / show downstream of one element: the canvas lights
   *  the answer and dims the rest (lib/trace, worked out from the live
   *  drawing, so it follows edits); null is no trace. */
  trace: TraceRequest | null
  setTrace: (t: TraceRequest | null) => void
  /** The meter point the zone-allocation dialog is for. */
  allocationMeter: string | null
  openZoneAllocation: (meterId: string) => void
}

const PREFIX = 'opendss-designer.'

export function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(PREFIX + key)
    return v === null ? fallback : v === '1'
  } catch {
    return fallback
  }
}

export function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(PREFIX + key, value)
  } catch {
    // storage unavailable -- the change still applies for this session
  }
}

export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key)
  } catch {
    return null
  }
}

const openKey = (k: PanelKey) => `${k}Open`

function readThemePref(): ThemePref {
  const v = readPref('theme')
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system'
}

function readPalette(): PhasePalette {
  try {
    const v = JSON.parse(readPref('phasePalette') ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

const initialPref = readThemePref()
const initialPalette = readPalette()

export interface TraceRequest {
  kind: 'upstream' | 'downstream'
  elementId: string
}

export const useUiStore = create<UiState>()((set, get) => ({
  dialog: null,
  openDialog: (dialog) => set({ dialog }),
  screenTarget: null,
  openScreening: (screenTarget) => set({ screenTarget, dialog: 'screen' }),
  sizingTarget: null,
  openSizing: (sizingTarget) => set({ sizingTarget, dialog: 'sizing' }),
  tccFocus: null,
  tccSignal: 0,
  plotTcc: (tccFocus) => set((s) => ({ tccFocus, tccSignal: s.tccSignal + 1 })),
  editingNote: null,
  setEditingNote: (editingNote) => set({ editingNote }),
  trace: null,
  setTrace: (trace) => set({ trace }),
  allocationMeter: null,
  openZoneAllocation: (allocationMeter) => set({ allocationMeter, dialog: 'zoneAllocate' }),
  closeDialog: () => set({ dialog: null }),

  panelOpen: {
    palette2: readFlag(openKey('palette2'), true),
    properties: readFlag(openKey('properties'), true),
    bottom: readFlag(openKey('bottom'), true),
  },
  setPanelOpen: (key, open) => {
    writePref(openKey(key), open ? '1' : '0')
    set({ panelOpen: { ...get().panelOpen, [key]: open } })
  },
  togglePanel: (key) => get().setPanelOpen(key, !get().panelOpen[key]),

  fileHandle: null,
  setFileHandle: (fileHandle) => set({ fileHandle }),

  routing: false,
  setRouting: (routing) => set({ routing }),

  view: 'schematic',
  setView: (view) => set({ view }),
  underlayEdit: false,
  setUnderlayEdit: (underlayEdit) => set(underlayEdit ? { underlayEdit, view: 'schematic' } : { underlayEdit }),
  mapWizard: false,
  setMapWizard: (mapWizard) => set(mapWizard ? { mapWizard, view: 'geographic' } : { mapWizard, mapTool: null }),
  mapTool: null,
  setMapTool: (mapTool) => set({ mapTool }),
  mapAnchor: null,
  setMapAnchor: (mapAnchor) => set({ mapAnchor }),
  basemap: ((): 'osm' | 'custom' | 'none' => {
    const v = readPref('basemap')
    return v === 'custom' || v === 'none' ? v : 'osm'
  })(),
  basemapUrl: readPref('basemapUrl') ?? '',
  setBasemap: (basemap, url) => {
    writePref('basemap', basemap)
    if (url !== undefined) writePref('basemapUrl', url)
    set(url !== undefined ? { basemap, basemapUrl: url } : { basemap })
  },

  showGrid: readFlag('showGrid', true),
  snapToGrid: readFlag('snapToGrid', true),
  setShowGrid: (v) => {
    writePref('showGrid', v ? '1' : '0')
    set({ showGrid: v })
  },
  setSnapToGrid: (v) => {
    writePref('snapToGrid', v ? '1' : '0')
    set({ snapToGrid: v })
  },

  themePref: initialPref,
  theme: resolveTheme(initialPref),
  setThemePref: (themePref) => {
    writePref('theme', themePref)
    const theme = resolveTheme(themePref)
    applyTheme(theme)
    set({ themePref, theme })
  },
  layoutDirection: readPref('layoutDirection') === 'LR' ? 'LR' : 'TB',
  setLayoutDirection: (layoutDirection) => {
    writePref('layoutDirection', layoutDirection)
    set({ layoutDirection })
  },
  phasePalette: initialPalette,
  setPhasePalette: (phasePalette) => {
    writePref('phasePalette', JSON.stringify(phasePalette))
    applyPhasePalette(phasePalette)
    set({ phasePalette })
  },
}))

// Paint the saved choice before the first render, and keep 'system' in step
// with the operating system.
applyTheme(useUiStore.getState().theme)
applyPhasePalette(initialPalette)
watchSystemTheme((dark) => {
  const { themePref } = useUiStore.getState()
  if (themePref !== 'system') return
  const theme: Theme = dark ? 'dark' : 'light'
  applyTheme(theme)
  useUiStore.setState({ theme })
})
