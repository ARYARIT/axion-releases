export type GraphNode = {
  file: string
  name: string
  version: string | null
  icon: string | null
  enabled: boolean
  modId: string | null
  requires: string[]
  requiredBy: string[]
  missing: string[]
}

// Что перестанет работать, если отключить мод: все включённые моды, которые зависят от него
// напрямую или через цепочку.
export function dependentsOf(nodes: GraphNode[], file: string): GraphNode[] {
  const by = new Map(nodes.map((n) => [n.file, n]))
  const seen = new Set([file])
  const out: GraphNode[] = []
  const queue = [file]
  while (queue.length) {
    const cur = by.get(queue.shift()!)
    if (!cur) continue
    for (const f of cur.requiredBy) {
      if (seen.has(f)) continue
      const n = by.get(f)
      if (!n || !n.enabled) continue // уже выключен, ломаться нечему
      seen.add(f)
      out.push(n)
      queue.push(f)
    }
  }
  return out
}

// Что нужно, чтобы мод заработал: выключенные моды, от которых он зависит (с цепочкой),
// и id зависимостей, которых в сборке нет совсем.
export function requirementsOf(nodes: GraphNode[], file: string): { off: GraphNode[]; missing: string[] } {
  const by = new Map(nodes.map((n) => [n.file, n]))
  const seen = new Set([file])
  const off: GraphNode[] = []
  const missing = new Set<string>()
  const queue = [file]
  while (queue.length) {
    const cur = by.get(queue.shift()!)
    if (!cur) continue
    cur.missing.forEach((m) => missing.add(m))
    for (const f of cur.requires) {
      if (seen.has(f)) continue
      const n = by.get(f)
      if (!n) continue
      seen.add(f)
      if (!n.enabled) off.push(n)
      queue.push(f)
    }
  }
  return { off, missing: [...missing] }
}