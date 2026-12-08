// What stands between an imported one-line and a solve, and what to do
// about each.
//
// A reading leaves loose ends: a breaker whose lead the scan lost, a scrap
// of lettering read as a bus. The validator finds them; this file turns
// each finding into a repair a person can accept or decline, in words about
// the drawing rather than about the model. Nothing is repaired unasked.

import { NODE_SIZE, SYMBOL_PITCH } from '../defaults'
import type { CircuitEdgeJSON, CircuitJSON, CircuitNodeJSON } from '../../types/circuit'

/** As the validator reports them. */
export interface Finding {
  severity: 'error' | 'warning'
  code: string
  message: string
  nodeId?: string | null
  edgeId?: string | null
}

export interface Fix {
  id: string
  /** `note` explains a finding that needs no repair, or has none here. */
  kind: 'connect' | 'remove' | 'note'
  severity: 'error' | 'warning'
  title: string
  detail: string
  /** Ticked to start with. */
  recommended: boolean
  /** The elements it is about, for showing where. */
  nodeIds: string[]
  apply?: (c: CircuitJSON) => CircuitJSON
}

const nameOf = (n: CircuitNodeJSON | undefined) => String(n?.params.name ?? n?.id ?? '?')
const KIND: Record<string, string> = {
  breaker: 'Breaker', fuse: 'Fused switch', transformer: 'Transformer', load: 'Load', generator: 'Generator',
  busbar: 'Bus', vsource: 'Source',
}

/** Where a terminal is on the drawing. */
export function terminalAt(n: CircuitNodeJSON, handle: string): { x: number; y: number; side: 'top' | 'bottom' | 'left' | 'right' } {
  const size = NODE_SIZE[n.type] ?? NODE_SIZE.load
  const turned = Number(n.params.rotation) === 270 || Number(n.params.rotation) === 90
  const w = turned ? size.h : size.w
  const h = turned ? size.w : size.h
  const x = n.position?.x ?? 0
  const y = n.position?.y ?? 0
  // t1 is at the top, but for a source, whose one terminal is at its foot.
  const first = handle === 't1' && n.type !== 'vsource'
  if (turned) return first ? { x, y: y + h / 2, side: 'left' } : { x: x + w, y: y + h / 2, side: 'right' }
  return first ? { x: x + w / 2, y, side: 'top' } : { x: x + w / 2, y: y + h, side: 'bottom' }
}

/** The named elements, in groups joined by conductors. */
function groups(circuit: CircuitJSON, ids: string[]): string[][] {
  const next = new Map<string, string[]>()
  // Only among the elements named: a stranded group ends where the
  // energised part of the drawing begins (at an open switch, say).
  const among = new Set(ids)
  for (const e of circuit.edges) {
    if (!among.has(e.source) || !among.has(e.target)) continue
    next.set(e.source, [...(next.get(e.source) ?? []), e.target])
    next.set(e.target, [...(next.get(e.target) ?? []), e.source])
  }
  const seen = new Set<string>()
  const out: string[][] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    const group: string[] = []
    const queue = [id]
    seen.add(id)
    while (queue.length) {
      const at = queue.pop()!
      group.push(at)
      for (const to of next.get(at) ?? []) {
        if (!seen.has(to)) {
          seen.add(to)
          queue.push(to)
        }
      }
    }
    out.push(group)
  }
  return out
}

const without = (c: CircuitJSON, ids: Set<string>): CircuitJSON => ({
  ...c,
  nodes: c.nodes.filter((n) => !ids.has(n.id)),
  edges: c.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)),
})

function names(nodes: (CircuitNodeJSON | undefined)[]): string {
  const all = nodes.filter((n) => n && n.type !== 'zone').map(nameOf)
  return all.length <= 5 ? all.join(', ') : `${all.slice(0, 5).join(', ')} and ${all.length - 5} more`
}

export function proposeFixes(circuit: CircuitJSON, findings: Finding[]): Fix[] {
  const byId = new Map(circuit.nodes.map((n) => [n.id, n]))
  const bars = circuit.nodes.filter((n) => n.type === 'busbar')
  const fixes: Fix[] = []
  const wiredHandles = new Set(circuit.edges.flatMap((e) => [`${e.source}:${e.sourceHandle}`, `${e.target}:${e.targetHandle}`]))

  // --- a terminal nothing is wired to ---
  for (const f of findings) {
    if (f.code !== 'unconnected-terminal' || !f.nodeId) continue
    const node = byId.get(f.nodeId)
    const handle = /terminal (t\d)/.exec(f.message)?.[1]
    if (!node || !handle) continue
    const what = `${KIND[node.type] ?? 'Element'} ${nameOf(node)}`
    const t = terminalAt(node, handle)
    // The bus this terminal points at: across its path, nearest first.
    const reach = 700
    const candidates = bars
      .map((b) => {
        const bx = b.position?.x ?? 0
        const by = (b.position?.y ?? 0) + NODE_SIZE.busbar.h / 2
        const bw = b.width ?? NODE_SIZE.busbar.w
        const over = t.x >= bx - SYMBOL_PITCH && t.x <= bx + bw + SYMBOL_PITCH
        const ahead = t.side === 'top' ? t.y - by : t.side === 'bottom' ? by - t.y : NaN
        return { b, bx, bw, dist: over && ahead > 0 && ahead <= reach ? ahead : Infinity }
      })
      .filter((c) => Number.isFinite(c.dist))
      .sort((p, q) => p.dist - q.dist)
    const hit = candidates[0]
    if (hit) {
      const row = t.side === 'top' ? 'c' : 'b'
      const count = Math.max(2, Math.floor(hit.bw / SYMBOL_PITCH))
      const want = Math.min(count - 1, Math.max(0, Math.round((t.x - hit.bx - SYMBOL_PITCH / 2) / SYMBOL_PITCH)))
      let pick = want
      for (let off = 0; off < count; off++) {
        const free = [want - off, want + off].find((i) => i >= 0 && i < count && !wiredHandles.has(`${hit.b.id}:${row}${i}`))
        if (free != null) {
          pick = free
          break
        }
      }
      const target = `${hit.b.id}:${row}${pick}`
      wiredHandles.add(target)
      fixes.push({
        id: `connect:${node.id}:${handle}`,
        kind: 'connect',
        severity: 'error',
        title: `${what} is not connected on its ${t.side === 'top' ? 'supply' : 'load'} side`,
        detail: `Wire it to bus ${nameOf(hit.b)}, the bus directly ${t.side === 'top' ? 'above' : 'below'} it. The scan most likely lost the lead between them.`,
        recommended: true,
        nodeIds: [node.id, hit.b.id],
        apply: (c) => ({
          ...c,
          edges: [
            ...c.edges,
            { id: `fix_${node.id}_${handle}`, type: 'wire', source: hit.b.id, sourceHandle: `${row}${pick}`, target: node.id, targetHandle: handle, params: {} } as CircuitEdgeJSON,
          ],
        }),
      })
    } else {
      fixes.push({
        id: `remove:${node.id}`,
        kind: 'remove',
        severity: 'error',
        title: `${what} is not connected on one side`,
        detail: 'There is no bus in line with it to wire it to. Remove it here, or leave it and connect it by hand in the editor.',
        recommended: true,
        nodeIds: [node.id],
        apply: (c) => without(c, new Set([node.id])),
      })
    }
  }

  // --- parts of the drawing no source reaches ---
  const stranded = findings.filter((f) => f.code === 'island' && f.nodeId).map((f) => f.nodeId!)
  // A terminal about to be wired up takes its whole group out of this list.
  const rescued = new Set(fixes.filter((f) => f.kind === 'connect').map((f) => f.nodeIds[0]))
  for (const group of groups(circuit, stranded)) {
    const members = group.map((id) => byId.get(id)).filter((n) => n != null)
    if (group.some((id) => rescued.has(id))) continue
    const gen = members.find((n) => n.type === 'generator')
    if (gen) {
      fixes.push({
        id: `note:${group[0]}`,
        kind: 'note',
        severity: 'warning',
        title: `The ${nameOf(gen)} side is de-energised`,
        detail:
          `${names(members)} are fed only by the generator, behind the open emergency legs of the transfer switches. ` +
          'That is how the drawing shows them: they are energised when a transfer switch is thrown. Nothing to fix.',
        recommended: false,
        nodeIds: group,
      })
      continue
    }
    const small = members.filter((n) => n.type !== 'zone').length <= 4
    fixes.push({
      id: `island:${group[0]}`,
      kind: 'remove',
      severity: 'warning',
      title: `${members.length === 1 ? `${KIND[members[0].type] ?? 'Element'} ${nameOf(members[0])} is` : `${members.length} elements are`} not connected to the rest`,
      detail: small
        ? `${names(members)}: most likely lettering or a detail read as part of the one-line. Remove.`
        : `${names(members)}: too much to be a stray mark. Leave it and connect it by hand, or tick to remove it.`,
      recommended: small,
      nodeIds: group,
      apply: (c) => without(c, new Set(group)),
    })
  }

  // --- anything else the validator said, as it said it ---
  const handled = new Set(['unconnected-terminal', 'island'])
  for (const f of findings) {
    if (handled.has(f.code)) continue
    fixes.push({
      id: `note:${f.code}:${f.nodeId ?? f.edgeId ?? fixes.length}`,
      kind: 'note',
      severity: f.severity,
      title: f.message,
      detail: 'No automatic fix: correct it in the editor (click it in the Problems tab to go to it).',
      recommended: false,
      nodeIds: f.nodeId ? [f.nodeId] : [],
    })
  }
  return fixes.sort((p, q) => Number(q.severity === 'error') - Number(p.severity === 'error'))
}

export function applyFixes(circuit: CircuitJSON, fixes: Fix[], chosen: Set<string>): CircuitJSON {
  let out = circuit
  // Wire first, then remove: a removal never takes away what a wire needs.
  for (const kind of ['connect', 'remove'] as const) {
    for (const f of fixes) if (f.kind === kind && f.apply && chosen.has(f.id)) out = f.apply(out)
  }
  // A transfer switch's box goes with its legs.
  const left = new Set(out.nodes.map((n) => n.id))
  return {
    ...out,
    nodes: out.nodes.filter((n) => !(n.type === 'zone' && n.id.endsWith('_zone') && !left.has(n.id.replace(/_zone$/, '_N')))),
  }
}
