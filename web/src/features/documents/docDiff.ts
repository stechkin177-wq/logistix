/** Построчное сравнение двух текстов разметки (наибольшая общая подпоследовательность). */
export interface DiffLine { kind: 'same' | 'add' | 'del'; text: string }

const MAX_LINES = 1500

export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  if (a.length > MAX_LINES || b.length > MAX_LINES) {
    return [...a.map((text) => ({ kind: 'del' as const, text })), ...b.map((text) => ({ kind: 'add' as const, text }))]
  }
  const n = a.length
  const m = b.length
  const w = m + 1
  const dp = new Int32Array((n + 1) * w)
  const at = (i: number, j: number) => dp[i * w + j] ?? 0
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1))
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ kind: 'same', text: a[i] ?? '' }); i++; j++ }
    else if (at(i + 1, j) >= at(i, j + 1)) { out.push({ kind: 'del', text: a[i] ?? '' }); i++ }
    else { out.push({ kind: 'add', text: b[j] ?? '' }); j++ }
  }
  while (i < n) out.push({ kind: 'del', text: a[i++] ?? '' })
  while (j < m) out.push({ kind: 'add', text: b[j++] ?? '' })
  return out
}

export function diffStat(lines: DiffLine[]): { added: number; removed: number } {
  return {
    added: lines.filter((l) => l.kind === 'add').length,
    removed: lines.filter((l) => l.kind === 'del').length,
  }
}
