// Keep layout metadata private to this parse. Plain string arrays still serialize as before.
const spans = new WeakMap<string[], Map<number, number>>()
export function addSpan(row: string[], column: number, height: number): void {
  if (!Number.isInteger(height) || height < 2 || height > 256) return
  let map = spans.get(row)
  if (!map) { map = new Map(); spans.set(row,map) }
  map.set(column,height)
}
export function rowSpan(row: string[], column: number): number {
  return spans.get(row)?.get(column) ?? 1
}
