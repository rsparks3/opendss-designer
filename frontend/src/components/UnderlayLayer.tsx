import { ControlButton, useStore, ViewportPortal } from '@xyflow/react'
import { useEffect, useRef, useState } from 'react'
import { dragUnderlay, loadUnderlayImage, type Grip } from '../lib/underlay'
import { beginGesture, endGesture, useCircuitStore } from '../store/circuitStore'
import { useUiStore } from '../store/uiStore'
import type { UnderlayJSON } from '../types/circuit'

/** A scanned drawing behind the one-line, in the drawing's own coordinates,
 *  so it pans and zooms with it. Ordinarily it takes no clicks and is left
 *  out of every export: it is there to be traced over and checked against.
 *  While it is being adjusted (View → Underlay → Move and resize) it comes
 *  to the front and is dragged by its body and resized by its corners. */
export function UnderlayLayer() {
  const underlay = useCircuitStore((s) => s.underlay)
  const editing = useUiStore((s) => s.underlayEdit)
  const zoom = useStore((s) => s.transform[2])
  const [url, setUrl] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const drag = useRef<{ grip: Grip; x: number; y: number; from: UnderlayJSON } | null>(null)
  const id = underlay?.id

  useEffect(() => {
    if (!id) return
    let live = true
    let made: string | null = null
    setUrl(null)
    setMissing(false)
    void loadUnderlayImage(id).then((blob) => {
      if (!live) return
      if (!blob) return setMissing(true)
      made = URL.createObjectURL(blob)
      setUrl(made)
    })
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [id])

  if (!underlay || !underlay.visible) return null
  const box = {
    transform: `translate(${underlay.x}px, ${underlay.y}px)`,
    width: underlay.width,
    height: underlay.height,
  }

  const start = (grip: Grip) => (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    drag.current = { grip, x: e.clientX, y: e.clientY, from: underlay }
    beginGesture()
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    e.stopPropagation()
    useCircuitStore.getState().setUnderlay(dragUnderlay(d.from, d.grip, (e.clientX - d.x) / zoom, (e.clientY - d.y) / zoom))
  }
  const stop = (e: React.PointerEvent) => {
    if (!drag.current) return
    e.stopPropagation()
    drag.current = null
    endGesture()
  }

  if (editing && url) {
    return (
      <ViewportPortal>
        <div
          className="underlay-layer underlay-editing nopan nodrag"
          data-testid="underlay-edit"
          style={box}
          onPointerDown={start('move')}
          onPointerMove={move}
          onPointerUp={stop}
          onPointerCancel={stop}
        >
          <img src={url} alt="" draggable={false} style={{ opacity: Math.max(0.5, underlay.opacity) }} />
          {(['nw', 'ne', 'sw', 'se'] as const).map((g) => (
            <div
              key={g}
              className={`underlay-grip ${g}`}
              data-testid={`underlay-grip-${g}`}
              // Stays a constant size on screen however far in or out.
              style={{ width: 14 / zoom, height: 14 / zoom, margin: -7 / zoom, borderWidth: 2 / zoom }}
              onPointerDown={start(g)}
              onPointerMove={move}
              onPointerUp={stop}
              onPointerCancel={stop}
            />
          ))}
        </div>
      </ViewportPortal>
    )
  }
  return (
    <ViewportPortal>
      {url ? (
        <img className="underlay-layer" src={url} alt="" draggable={false} style={{ ...box, opacity: underlay.opacity }} />
      ) : missing ? (
        <div className="underlay-layer underlay-missing" style={box}>
          The scan for this drawing ({underlay.name}) is not stored in this browser. File → Import from → One-line from a
          PDF puts it back.
        </div>
      ) : null}
    </ViewportPortal>
  )
}

/** Canvas buttons for the scan: show or hide it, and move it. Only there
 *  when the drawing has one. */
export function UnderlayControls() {
  const underlay = useCircuitStore((s) => s.underlay)
  const editing = useUiStore((s) => s.underlayEdit)
  if (!underlay) return null
  const label = underlay.visible ? 'Hide the scan behind the drawing' : 'Show the scan behind the drawing'
  return (
    <>
      <ControlButton
        title={label}
        aria-label={label}
        aria-pressed={underlay.visible}
        className={underlay.visible ? 'underlay-toggle on' : 'underlay-toggle'}
        onClick={() => {
          if (underlay.visible) useUiStore.getState().setUnderlayEdit(false)
          useCircuitStore.getState().setUnderlay({ ...underlay, visible: !underlay.visible })
        }}
      >
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M3 11 l3-4 2.5 3 2-2 2.5 3z" fill="currentColor" />
          {!underlay.visible && <path d="M1 15 L15 1" stroke="currentColor" strokeWidth="1.6" />}
        </svg>
      </ControlButton>
      <ControlButton
        title={editing ? 'Finish moving the scan' : 'Move and resize the scan'}
        aria-label={editing ? 'Finish moving the scan' : 'Move and resize the scan'}
        aria-pressed={editing}
        className={editing ? 'underlay-toggle on' : 'underlay-toggle'}
        onClick={() => {
          if (!editing && !underlay.visible) useCircuitStore.getState().setUnderlay({ ...underlay, visible: true })
          useUiStore.getState().setUnderlayEdit(!editing)
        }}
      >
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M8 1 l2.5 3h-5z M8 15 l2.5-3h-5z M1 8 l3-2.5v5z M15 8 l-3-2.5v5z M7.3 4h1.4v8H7.3z M4 7.3h8v1.4H4z" fill="currentColor" />
        </svg>
      </ControlButton>
    </>
  )
}

/** Says what the pointer does while the scan is being adjusted, and ends it. */
export function UnderlayBanner() {
  const editing = useUiStore((s) => s.underlayEdit)
  const underlay = useCircuitStore((s) => s.underlay)
  const done = () => useUiStore.getState().setUnderlayEdit(false)
  useEffect(() => {
    if (!editing) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && done()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing])
  // Nothing to adjust: leave the mode rather than strand the canvas in it.
  useEffect(() => {
    if (editing && !underlay) done()
  }, [editing, underlay])
  if (!editing || !underlay) return null
  return (
    <div className="canvas-hint underlay-banner" role="status">
      Moving the scan: drag it to move, drag a corner to resize. The drawing stays put.
      <button type="button" onClick={done}>Done</button>
    </div>
  )
}
