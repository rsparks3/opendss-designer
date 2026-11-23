import { useEffect, useMemo, useState } from 'react'
import type { Placement } from '../lib/geoPlacement'
import {
  fromLocal,
  layoutFromLengths,
  layoutFromOneLine,
  lengthTable,
  lineMetres,
  MAX_LENGTH_LAYOUT,
  pinnable,
  placeTargets,
  toLocal,
  type Local,
  type LonLat,
} from '../lib/mapWizard'
import { beginGesture, endGesture, useCircuitStore } from '../store/circuitStore'
import { useUiStore } from '../store/uiStore'
import type { GeoPoint } from '../types/circuit'

type Step = 'site' | 'layout' | 'lengths'

interface Props {
  placement: Placement
  /** False when the coordinates are on a plain grid (no coordinate system). */
  mapped: boolean
  writeGeo: (moves: Record<string, LonLat | null>) => void
  lonLatOfWorld: (w: { x: number; y: number }) => LonLat
  lonLatOfGeo: (g: GeoPoint) => LonLat | null
}

const center = (p: LonLat, zoom = 17) =>
  window.dispatchEvent(new CustomEvent('opendss:map-center', { detail: { ...p, zoom } }))
const fitView = () => window.dispatchEvent(new Event('opendss:fit-view'))

const fmtM = (m: number | null) => (m == null ? '—' : m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`)

/** Map view → Map wizard: find the site, lay the circuit out around it (from
 *  the one-line or from the line lengths), place or pin elements by
 *  clicking, and compare the lines' lengths with the map. */
export function MapWizard({ placement, mapped, writeGeo, lonLatOfWorld, lonLatOfGeo }: Props) {
  const nodes = useCircuitStore((s) => s.nodes)
  const edges = useCircuitStore((s) => s.edges)
  const activeScenario = useCircuitStore((s) => s.activeScenario)
  const tool = useUiStore((s) => s.mapTool)
  const setTool = useUiStore((s) => s.setMapTool)
  const anchor = useUiStore((s) => s.mapAnchor)
  const setAnchor = useUiStore((s) => s.setMapAnchor)
  const [step, setStep] = useState<Step>(placement.own.size ? 'layout' : 'site')

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const nameOf = (id: string) => String(byId.get(id)?.data.params.name ?? id)
  const targets = useMemo(() => placeTargets(nodes, edges), [nodes, edges])
  const unplaced = targets.filter((id) => !placement.own.has(id))
  const placedIds = [...placement.own]
  const pinCandidates = nodes.filter((n) => pinnable(n) && !placement.own.has(n.id) && !targets.includes(n.id))

  // Where the circuit already is stands in for the site when none is given.
  const ownLonLat = useMemo(() => {
    const out = new Map<string, LonLat>()
    for (const id of placement.own) {
      const w = placement.pos.get(id)
      if (w) out.set(id, lonLatOfWorld(w))
    }
    return out
  }, [placement, lonLatOfWorld])
  useEffect(() => {
    if (anchor || !ownLonLat.size) return
    let lon = 0
    let lat = 0
    for (const p of ownLonLat.values()) {
      lon += p.lon / ownLonLat.size
      lat += p.lat / ownLonLat.size
    }
    setAnchor({ lon, lat })
  }, [anchor, ownLonLat, setAnchor])

  // Placing walks down the list: once the element has its place, the next.
  useEffect(() => {
    if (tool?.kind !== 'place' || !placement.own.has(tool.id)) return
    const at = targets.indexOf(tool.id)
    const next = [...targets.slice(at + 1), ...targets.slice(0, Math.max(at, 0))].find((id) => !placement.own.has(id))
    setTool(next && at >= 0 ? { kind: 'place', id: next } : null)
  }, [tool, placement, targets, setTool])

  // Esc stops waiting for a click.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setTool(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setTool])

  const close = () => useUiStore.getState().setMapWizard(false)

  if (activeScenario) {
    return (
      <Shell onClose={close}>
        <p>Coordinates belong to the base case: the wizard edits them there.</p>
        <button type="button" onClick={() => useCircuitStore.getState().activateScenario(null)}>
          Return to base case
        </button>
      </Shell>
    )
  }
  if (!mapped) {
    return (
      <Shell onClose={close}>
        <p>
          This circuit's coordinates have no coordinate system the app recognises, so they are on a plain grid and
          cannot be put on a map. Set the coordinate system first.
        </p>
        <button type="button" onClick={() => useUiStore.getState().openDialog('project')}>
          Set the coordinate system…
        </button>
      </Shell>
    )
  }

  return (
    <Shell onClose={close}>
      <div className="map-wizard-steps" role="tablist" aria-label="Map wizard steps">
        {(
          [
            ['site', '1 Site'],
            ['layout', '2 Place'],
            ['lengths', '3 Lengths'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={step === k}
            className={step === k ? 'active' : ''}
            onClick={() => setStep(k)}
          >
            {label}
          </button>
        ))}
      </div>
      {step === 'site' && <SiteStep onNext={() => setStep('layout')} />}
      {step === 'layout' && (
        <PlaceStep
          targets={targets}
          unplaced={unplaced}
          placedIds={placedIds}
          pinCandidates={pinCandidates.map((n) => n.id)}
          nameOf={nameOf}
          typeOf={(id) => byId.get(id)?.type ?? ''}
          ownLonLat={ownLonLat}
          writeGeo={writeGeo}
          onNext={() => setStep('lengths')}
          onSite={() => setStep('site')}
        />
      )}
      {step === 'lengths' && (
        <LengthsStep
          placement={placement}
          lonLatOfWorld={lonLatOfWorld}
          lonLatOfGeo={lonLatOfGeo}
        />
      )}
    </Shell>
  )
}

function Shell({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <aside className="map-wizard" aria-label="Map wizard" onKeyDown={(e) => e.stopPropagation()}>
      <div className="map-wizard-head">
        <b>Map wizard</b>
        <button type="button" className="map-wizard-close" aria-label="Close the map wizard" onClick={onClose}>
          ×
        </button>
      </div>
      {children}
    </aside>
  )
}

// --- 1. the site -------------------------------------------------------------

interface Found {
  name: string
  lon: number
  lat: number
}

function SiteStep({ onNext }: { onNext: () => void }) {
  const tool = useUiStore((s) => s.mapTool)
  const setTool = useUiStore((s) => s.setMapTool)
  const anchor = useUiStore((s) => s.mapAnchor)
  const setAnchor = useUiStore((s) => s.setMapAnchor)
  const [typed, setTyped] = useState('')
  const [typedError, setTypedError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)

  const go = (p: LonLat) => {
    setAnchor(p)
    center(p)
  }
  const goTyped = () => {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(typed)
    const lat = m ? Number(m[1]) : NaN
    const lon = m ? Number(m[2]) : NaN
    if (!m || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      setTypedError('Enter latitude, longitude in decimal degrees, e.g. 33.4242, -111.9281')
      return
    }
    setTypedError(null)
    go({ lon, lat })
  }
  const search = async () => {
    if (!query.trim()) return
    setSearching(true)
    setSearchError(null)
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(query.trim())}`
      const r = await fetch(url, { headers: { Accept: 'application/json' } })
      if (!r.ok) throw new Error(`the service answered ${r.status}`)
      const list = (await r.json()) as { display_name: string; lon: string; lat: string }[]
      setFound(list.map((f) => ({ name: f.display_name, lon: Number(f.lon), lat: Number(f.lat) })))
    } catch (err) {
      setFound(null)
      setSearchError(`Search failed: ${(err as Error).message}`)
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="map-wizard-body">
      <p className="map-wizard-hint">Where is the site? Everything is placed around it.</p>
      <div className="map-wizard-row">
        {tool?.kind === 'anchor' ? (
          <>
            <span className="map-wizard-waiting">Click the map where the site is…</span>
            <button type="button" onClick={() => setTool(null)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setTool({ kind: 'anchor' })} title="Pan and zoom to the site, then click it">
            Click on the map
          </button>
        )}
      </div>
      <label className="map-wizard-field">
        Latitude, longitude
        <span className="map-wizard-row">
          <input
            aria-label="Latitude, longitude"
            placeholder="33.4242, -111.9281"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && goTyped()}
          />
          <button type="button" onClick={goTyped}>
            Go
          </button>
        </span>
      </label>
      {typedError && <div className="map-wizard-error">{typedError}</div>}
      <label className="map-wizard-field">
        Address or place
        <span className="map-wizard-row">
          <input
            aria-label="Address or place"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void search()}
          />
          <button type="button" disabled={searching || !query.trim()} onClick={() => void search()}>
            {searching ? 'Searching…' : 'Search'}
          </button>
        </span>
      </label>
      <div className="map-wizard-note">
        Search sends what you type to OpenStreetMap's Nominatim service. Leave it out for a site whose address should
        stay private, and click or type coordinates instead.
      </div>
      {searchError && <div className="map-wizard-error">{searchError}</div>}
      {found && (
        <ul className="map-wizard-list" aria-label="Search results">
          {found.length === 0 && <li className="map-wizard-hint">Nothing found.</li>}
          {found.map((f, i) => (
            <li key={i}>
              <button type="button" onClick={() => go(f)}>
                {f.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {anchor && (
        <div className="map-wizard-row map-wizard-site">
          <span>
            Site: {anchor.lat.toFixed(5)}, {anchor.lon.toFixed(5)}
          </span>
          <button type="button" onClick={() => center(anchor)}>
            Show
          </button>
        </div>
      )}
      <div className="map-wizard-actions">
        <button type="button" className="modal-primary" disabled={!anchor} onClick={onNext}>
          Next: place the circuit
        </button>
      </div>
    </div>
  )
}

// --- 2. laying out and placing -------------------------------------------------

interface PlaceProps {
  targets: string[]
  unplaced: string[]
  placedIds: string[]
  pinCandidates: string[]
  nameOf: (id: string) => string
  typeOf: (id: string) => string
  ownLonLat: Map<string, LonLat>
  writeGeo: (moves: Record<string, LonLat | null>) => void
  onNext: () => void
  onSite: () => void
}

function PlaceStep({ targets, unplaced, placedIds, pinCandidates, nameOf, typeOf, ownLonLat, writeGeo, onNext, onSite }: PlaceProps) {
  const tool = useUiStore((s) => s.mapTool)
  const setTool = useUiStore((s) => s.setMapTool)
  const anchor = useUiStore((s) => s.mapAnchor)
  const nodes = useCircuitStore((s) => s.nodes)
  const edges = useCircuitStore((s) => s.edges)
  const [method, setMethod] = useState<'oneline' | 'lengths'>('oneline')
  const [span, setSpan] = useState(() => defaultSpan(edges))
  const [rotation, setRotation] = useState(0)
  const [confirmClear, setConfirmClear] = useState(false)
  const placing = tool?.kind === 'place' ? tool.id : null
  const tooMany = method === 'lengths' && targets.length > MAX_LENGTH_LAYOUT

  const layOut = () => {
    if (!anchor || !unplaced.length) return
    const fixed = new Map<string, Local>()
    for (const [id, p] of ownLonLat) fixed.set(id, toLocal(p, anchor))
    const opts = { spanMetres: span, rotationDeg: rotation }
    const local =
      method === 'lengths'
        ? layoutFromLengths(nodes, edges, unplaced, fixed, opts)
        : layoutFromOneLine(nodes, unplaced, fixed, opts)
    const moves: Record<string, LonLat> = {}
    for (const [id, p] of local) moves[id] = fromLocal(p, anchor)
    writeGeo(moves)
    setTool(null)
    requestAnimationFrame(fitView)
  }

  const clearAll = () => {
    const store = useCircuitStore.getState()
    beginGesture()
    try {
      store.setGeo(Object.fromEntries(store.nodes.filter((n) => n.data.geo).map((n) => [n.id, null])))
      store.setRoutes(Object.fromEntries(store.edges.filter((e) => e.data?.geometry?.length).map((e) => [e.id, null])))
    } finally {
      endGesture()
    }
    setConfirmClear(false)
    setTool(null)
  }

  if (!anchor && !placedIds.length) {
    return (
      <div className="map-wizard-body">
        <p>Find the site first.</p>
        <button type="button" onClick={onSite}>
          Back to the site
        </button>
      </div>
    )
  }

  return (
    <div className="map-wizard-body">
      <fieldset className="map-wizard-box">
        <legend>Auto layout</legend>
        <label className="prefs-radio">
          <input type="radio" name="mw-method" checked={method === 'oneline'} onChange={() => setMethod('oneline')} /> from
          the one-line drawing
        </label>
        <label className="prefs-radio">
          <input type="radio" name="mw-method" checked={method === 'lengths'} onChange={() => setMethod('lengths')} /> from
          the line lengths
        </label>
        <div className="map-wizard-grid">
          <label>
            Across (m)
            <input
              type="number"
              aria-label="Layout width in metres"
              min={1}
              value={span}
              onChange={(e) => setSpan(Math.max(1, Number(e.target.value) || 1))}
            />
          </label>
          <label>
            Turn (°)
            <input
              type="number"
              aria-label="Layout rotation in degrees"
              value={rotation}
              onChange={(e) => setRotation(Number(e.target.value) || 0)}
            />
          </label>
        </div>
        <div className="map-wizard-hint">
          {method === 'oneline'
            ? placedIds.length >= 2
              ? 'The drawing is fitted to what is already placed; width and turn are ignored.'
              : 'Keeps the one-line arrangement, scaled to the width and centred on the site.'
            : 'Spaces elements so straight distances follow the cable lengths, starting from the one-line shape. Lines with no length count as 100 m.'}
        </div>
        {tooMany && (
          <div className="map-wizard-error">Too many elements for the line-length layout ({targets.length}); use the one-line.</div>
        )}
        <button type="button" className="modal-primary" disabled={!unplaced.length || tooMany} onClick={layOut}>
          {unplaced.length ? `Lay out ${unplaced.length} not placed` : 'Everything is placed'}
        </button>
      </fieldset>

      <div className="map-wizard-section">
        <b>Not placed ({unplaced.length})</b>
        <span className="map-wizard-hint"> pick one, then click the map</span>
      </div>
      {placing && (
        <div className="map-wizard-row map-wizard-waiting">
          <span>Click where {nameOf(placing)} goes…</span>
          <button type="button" onClick={() => setTool(null)}>
            Stop
          </button>
        </div>
      )}
      <ul className="map-wizard-list" aria-label="Not placed">
        {unplaced.map((id) => (
          <li key={id} className={placing === id ? 'active' : ''}>
            <button type="button" onClick={() => setTool({ kind: 'place', id })}>
              {nameOf(id)} <span className="map-wizard-type">{typeOf(id)}</span>
            </button>
          </li>
        ))}
      </ul>

      <label className="map-wizard-field">
        Pin another element to its own place
        <select
          aria-label="Pin an element"
          value=""
          onChange={(e) => e.target.value && setTool({ kind: 'place', id: e.target.value })}
        >
          <option value="">choose…</option>
          {pinCandidates.map((id) => (
            <option key={id} value={id}>
              {nameOf(id)} ({typeOf(id)})
            </option>
          ))}
        </select>
      </label>

      {placedIds.length > 0 && (
        <details className="map-wizard-placed">
          <summary>Placed ({placedIds.length}): select one on the map to drag it</summary>
          <ul className="map-wizard-list" aria-label="Placed">
            {placedIds.map((id) => (
              <li key={id}>
                <span>
                  {nameOf(id)} <span className="map-wizard-type">{typeOf(id)}</span>
                </span>
                <button type="button" title="Place it again" onClick={() => setTool({ kind: 'place', id })}>
                  Move
                </button>
                <button type="button" title="Take it off the map" onClick={() => writeGeo({ [id]: null })}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="map-wizard-hint">Double-click a line to add a bend; drag a bend to move it, double-click it to remove it.</div>

      <div className="map-wizard-actions">
        {confirmClear ? (
          <>
            <span>Clear every coordinate and bend?</span>
            <button type="button" className="danger" onClick={clearAll}>
              Clear
            </button>
            <button type="button" onClick={() => setConfirmClear(false)}>
              Keep
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={!placedIds.length} onClick={() => setConfirmClear(true)}>
              Clear coordinates
            </button>
            <button type="button" className="modal-primary" onClick={onNext}>
              Next: check lengths
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/** A width that suits the circuit: the longest line run, or 300 m. */
function defaultSpan(edges: { type?: string; data?: { params: Record<string, unknown> } }[]): number {
  let total = 0
  for (const e of edges) if (e.type === 'line') total += lineMetres(e.data?.params ?? {}) ?? 0
  return total > 0 ? Math.round(Math.min(Math.max(total / 2, 100), 5000)) : 300
}

// --- 3. lengths ----------------------------------------------------------------

function LengthsStep({
  placement,
  lonLatOfWorld,
  lonLatOfGeo,
}: {
  placement: Placement
  lonLatOfWorld: (w: { x: number; y: number }) => LonLat
  lonLatOfGeo: (g: GeoPoint) => LonLat | null
}) {
  const edges = useCircuitStore((s) => s.edges)
  const rows = useMemo(
    () =>
      lengthTable(
        edges,
        (id) => {
          const w = placement.pos.get(id)
          return w ? lonLatOfWorld(w) : null
        },
        (e) => (e.data?.geometry ?? []).map(lonLatOfGeo).filter((p): p is LonLat => !!p),
      ),
    [edges, placement, lonLatOfWorld, lonLatOfGeo],
  )
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const lineCount = edges.filter((e) => e.type === 'line' && e.data?.params.reactor !== true).length

  const update = () => {
    const store = useCircuitStore.getState()
    beginGesture()
    try {
      for (const r of rows) if (ticked.has(r.id)) store.updateEdgeParams(r.id, { length: r.mapInUnits, units: r.units })
    } finally {
      endGesture()
    }
    setTicked(new Set())
  }

  return (
    <div className="map-wizard-body">
      <p className="map-wizard-hint">
        Each line's entered length against its distance on the map (bends included). Map positions never change a
        result; tick a line to take its map length.
      </p>
      {rows.length < lineCount && (
        <div className="map-wizard-hint">{lineCount - rows.length} line(s) not shown: one end is not on the map yet.</div>
      )}
      {rows.length > 0 ? (
        <table className="bp-table map-wizard-table" aria-label="Line lengths">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="Tick all"
                  checked={ticked.size === rows.length}
                  onChange={(e) => setTicked(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                />
              </th>
              <th>Line</th>
              <th>Entered</th>
              <th>Map</th>
              <th>Diff</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const diff = r.enteredM ? ((r.mapM - r.enteredM) / r.enteredM) * 100 : null
              return (
                <tr key={r.id} className={diff == null || Math.abs(diff) > 10 ? 'warning' : ''}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Use the map length for ${r.name}`}
                      checked={ticked.has(r.id)}
                      onChange={(e) => {
                        const next = new Set(ticked)
                        if (e.target.checked) next.add(r.id)
                        else next.delete(r.id)
                        setTicked(next)
                      }}
                    />
                  </td>
                  <td>{r.name}</td>
                  <td>{fmtM(r.enteredM)}</td>
                  <td title={`${r.mapInUnits} ${r.units}`}>{fmtM(r.mapM)}</td>
                  <td>{diff == null ? '—' : `${diff > 0 ? '+' : ''}${Math.round(diff)} %`}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <p>No line has both ends on the map yet.</p>
      )}
      <div className="map-wizard-actions">
        <button type="button" className="modal-primary" disabled={!ticked.size} onClick={update}>
          {ticked.size ? `Use the map length for ${ticked.size} line${ticked.size > 1 ? 's' : ''}` : 'Tick lines to update'}
        </button>
      </div>
    </div>
  )
}
