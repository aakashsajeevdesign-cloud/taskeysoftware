export function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function mergeRowsThreeWay<T extends { id: number | string }>(
  baseline: T[],
  local: T[],
  remote: T[],
): T[] {
  const baselineRows = new Map(baseline.map((row) => [row.id, row]))
  const localRows = new Map(local.map((row) => [row.id, row]))
  const remoteRows = new Map(remote.map((row) => [row.id, row]))
  const ids = new Set([...baselineRows.keys(), ...localRows.keys(), ...remoteRows.keys()])
  const merged: T[] = []

  for (const id of ids) {
    const baseRow = baselineRows.get(id)
    const localRow = localRows.get(id)
    const remoteRow = remoteRows.get(id)
    const selected = stableSerialize(localRow) !== stableSerialize(baseRow) ? localRow : remoteRow
    if (selected) merged.push(selected)
  }

  return merged
}
