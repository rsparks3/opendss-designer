import { useRef } from 'react'
import { useReactFlow } from '@xyflow/react'
import { renderedEdgePoints } from '../lib/edgeGeometry'
import { effectivePhasing } from '../lib/phasing'
import { allOfType, downstreamOf, onPhase } from '../lib/selection'
import { isAnnotation, NODE_SIZE } from '../lib/defaults'
import { useCircuitStore } from '../store/circuitStore'
import { useResultsStore } from '../store/resultsStore'
import { useUiStore } from '../store/uiStore'
import type { NodeType } from '../types/circuit'
import { typeLabel } from './BulkEditor'
import { findMaxLoad } from '../lib/headroom'

export interface MenuTarget {
  /** 'pane' is empty canvas; its id is unused. */
  kind: 'node' | 'edge' | 'pane'
  id: string
  x: number
  y: number
}

interface MenuItem {
  label: string
  hint?: string
  danger?: boolean
  action: () => void
}

/** Right-click menu for nodes, edges and empty canvas. */
export function ContextMenu({ target, onClose }: { target: MenuTarget; onClose: () => void }) {
  const { deleteElements, screenToFlowPosition } = useReactFlow()
  // The canvas pans on the right button, so its menu opens when the button
  // is released. Windows sends the browser's own contextmenu event after
  // that release (Linux and macOS send it on the press), and it lands on the
  // backdrop this menu has just drawn: that one belongs to the gesture that
  // opened the menu and must not close it.
  const openedAt = useRef(performance.now())
  const store = useCircuitStore.getState()
  const node = target.kind === 'node' ? store.nodes.find((n) => n.id === target.id) : undefined
  const edge = target.kind === 'edge' ? store.edges.find((e) => e.id === target.id) : undefined

  const items: MenuItem[] = []
  const at = () => screenToFlowPosition({ x: target.x, y: target.y }, { snapToGrid: false })
  const writeNote = (pos: { x: number; y: number }, pointAt?: string) => {
    const id = store.addNote(pos, pointAt)
    useUiStore.getState().setEditingNote(id)
  }

  if (target.kind === 'pane') {
    items.push({ label: 'Add note here', hint: 'N', action: () => writeNote(at()) })
    items.push({ label: 'Add zone here', hint: 'Z', action: () => void store.addNodeAt('zone', at()) })
    items.push({ label: 'Add transfer switch here', action: () => void store.addTransferSwitchAt(at()) })
  }
  // Either leg of a transfer switch throws the pair.
  const transfer = node?.type === 'breaker' && typeof node.data.params.transfer === 'string' ? node.data.params.transfer : ''
  if (transfer && store.nodes.filter((n) => n.data.params.transfer === transfer).length === 2) {
    const normal = store.nodes.find((n) => n.data.params.transfer === transfer && n.data.params.tie !== true)
    const onNormal = normal?.data.params.closed !== false
    items.push({
      label: `Transfer ${transfer} to ${onNormal ? 'emergency' : 'normal'}`,
      action: () => store.throwTransferSwitch(transfer),
    })
  }

  if (node?.type === 'note') {
    items.push({ label: 'Edit text', action: () => useUiStore.getState().setEditingNote(node.id) })
  } else if (node && node.type !== 'zone') {
    // Up and to the right of the element, clear of its label.
    const size = NODE_SIZE[(node.type as NodeType) ?? 'load']
    const w = (node.measured?.width ?? node.width ?? size.w) as number
    items.push({
      label: 'Add note pointing here',
      action: () => writeNote({ x: node.position.x + w + 120, y: node.position.y - 40 }, node.id),
    })
  }

  if (node) {
    // Everything that compiles to a switch can be opened and closed here.
    const SWITCH_LABELS: Record<string, [string, string]> = {
      breaker: ['Open breaker', 'Close breaker'],
      fuse: ['Blow fuse', 'Replace fuse'],
      recloser: ['Open recloser', 'Close recloser'],
      relay: ['Open relay', 'Close relay'],
    }
    const labels = SWITCH_LABELS[node.type ?? '']
    if (labels) {
      const closed = node.data.params.closed !== false
      items.push({
        label: closed ? labels[0] : labels[1],
        action: () => store.updateNodeParams(node.id, { closed: !closed }),
      })
    }
    if (['breaker', 'fuse', 'recloser', 'relay', 'transformer', 'busbar'].includes(node.type ?? '')) {
      items.push({
        label: 'Size backup for downstream…',
        action: () => useUiStore.getState().openSizing(node.id),
      })
    }
    if (node.type === 'fuse' || node.type === 'recloser' || node.type === 'relay') {
      items.push({
        label: 'Plot TCC',
        action: () => {
          useUiStore.getState().plotTcc(node.id)
          useResultsStore.getState().requestGraphTab()
        },
      })
    }
    if (node.type === 'busbar' || node.type === 'load') {
      items.push({
        label: 'Find maximum load here',
        action: () => void findMaxLoad(node.id),
      })
    }
    if (node.type !== 'busbar' && !isAnnotation(node)) {
      items.push({
        label: 'Screen a DER here…',
        action: () => useUiStore.getState().openScreening(node.id),
      })
      items.push({ label: 'Rotate 90°', hint: 'R', action: () => store.rotateNodes([node.id]) })
      items.push({ label: 'Flip horizontally', hint: 'Shift+H', action: () => store.flipNodes([node.id], 'horizontal') })
    }
    items.push({
      label: 'Duplicate',
      hint: 'Ctrl+D',
      action: () => {
        // Right-clicking inside a multi-selection duplicates the whole
        // selection; otherwise just this node.
        if (!node.selected) store.selectOnly('node', node.id)
        useCircuitStore.getState().duplicateSelection()
      },
    })
    items.push({
      label: 'Delete',
      hint: 'Del',
      danger: true,
      action: () => void deleteElements({ nodes: [{ id: node.id }] }),
    })
  }

  if (edge) {
    if (edge.type === 'line') {
      items.push({
        label: 'Split line here',
        action: () => {
          store.splitLine(edge.id, at(), renderedEdgePoints(edge.id))
        },
      })
    }
    if (edge.type === 'line') {
      items.push({
        label: 'Add note pointing here',
        action: () => {
          const p = at()
          writeNote({ x: p.x + 120, y: p.y - 60 }, edge.id)
        },
      })
    }
    if (edge.data?.waypoints?.length) {
      items.push({
        label: 'Straighten (remove waypoints)',
        action: () => store.setEdgeWaypoints(edge.id, []),
      })
    }
    items.push({
      label: 'Delete',
      hint: 'Del',
      danger: true,
      action: () => void deleteElements({ edges: [{ id: edge.id }] }),
    })
  }

  // Ways of picking many elements at once, for a bulk edit in the
  // properties panel. Downstream follows the feeder away from the source;
  // the type and phase picks come from the element clicked.
  const type = node ? node.type ?? '' : edge?.type === 'line' ? 'line' : ''
  const picked = node ? { kind: 'node' as const, id: node.id } : edge ? { kind: 'edge' as const, id: edge.id } : null
  if (picked && !(node && isAnnotation(node)) && (node || edge?.type === 'line')) {
    const setTrace = useUiStore.getState().setTrace
    items.push({ label: 'Trace to source', action: () => setTrace({ kind: 'upstream', elementId: picked.id }) })
    if (node?.type !== 'load') {
      items.push({ label: 'Show downstream', action: () => setTrace({ kind: 'downstream', elementId: picked.id }) })
    }
    const METER_TYPES = ['vsource', 'transformer', 'regulator', 'breaker', 'fuse', 'recloser', 'relay']
    if ((node && METER_TYPES.includes(node.type ?? '')) || edge?.type === 'line') {
      items.push({
        label: 'Allocate to a metered value…',
        action: () => useUiStore.getState().openZoneAllocation(picked.id),
      })
    }
    items.push({
      label: 'Select everything downstream',
      action: () => store.selectMany(downstreamOf(store.nodes, store.edges, picked)),
    })
  }
  if (type && type !== 'busbar' && type !== 'vsource') {
    const plural = typeLabel(type, 2)
    items.push({
      label: `Select all ${plural}`,
      action: () => store.selectMany(allOfType(store.nodes, store.edges, type)),
    })
    const params = node ? node.data.params : edge?.data?.params
    if (params && 'phases' in params) {
      for (const letter of effectivePhasing(params)) {
        items.push({
          label: `Select all ${plural} on phase ${letter}`,
          action: () => {
            const all = allOfType(store.nodes, store.edges, type)
            store.selectMany({
              nodeIds: all.nodeIds.filter((id) =>
                onPhase(store.nodes.find((n) => n.id === id)?.data.params, letter)),
              edgeIds: all.edgeIds.filter((id) =>
                onPhase(store.edges.find((e) => e.id === id)?.data?.params, letter)),
            })
          },
        })
      }
    }
  }
  // A mixed multi-selection can be narrowed to one of its types.
  const selNodes = store.nodes.filter((n) => n.selected)
  const selLines = store.edges.filter((e) => e.selected && e.type === 'line')
  const selTypes = new Set<string>([...selNodes.map((n) => n.type ?? ''), ...selLines.map(() => 'line')])
  if (selTypes.size > 1) {
    for (const t of selTypes) {
      const n = t === 'line' ? selLines.length : selNodes.filter((x) => x.type === t).length
      items.push({
        label: `Keep only the ${n} ${typeLabel(t, n)} selected`,
        action: () =>
          store.selectMany({
            nodeIds: selNodes.filter((x) => x.type === t).map((x) => x.id),
            edgeIds: t === 'line' ? selLines.map((x) => x.id) : [],
          }),
      })
    }
  }

  if (!items.length) return null

  return (
    <>
      <div className="menu-backdrop" onClick={onClose} onContextMenu={(e) => {
          e.preventDefault()
          const sameGesture = performance.now() - openedAt.current < 400
            && Math.abs(e.clientX - target.x) < 4 && Math.abs(e.clientY - target.y) < 4
          if (!sameGesture) onClose()
        }}
      />
      <div className="context-menu" style={{ left: target.x, top: target.y }}>
        {items.map((item) => (
          <button
            key={item.label}
            className={item.danger ? 'danger' : ''}
            onClick={() => {
              item.action()
              onClose()
            }}
          >
            {item.label}
            {item.hint && <span className="kbd-hint">{item.hint}</span>}
          </button>
        ))}
      </div>
    </>
  )
}
