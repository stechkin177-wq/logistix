import type { ReactNode } from 'react'

/** Подсветить найденное слово в тексте результата. */
export function highlight(text: string, needle: string) {
  if (!needle) return text
  const lower = text.toLowerCase()
  const q = needle.toLowerCase()
  const out: ReactNode[] = []
  let from = 0
  for (;;) {
    const at = lower.indexOf(q, from)
    if (at < 0) break
    if (at > from) out.push(text.slice(from, at))
    out.push(<mark key={at} className="rounded bg-amber-200 px-0.5 text-ink dark:bg-amber-500/40 dark:text-ink">{text.slice(at, at + q.length)}</mark>)
    from = at + q.length
  }
  out.push(text.slice(from))
  return out
}
