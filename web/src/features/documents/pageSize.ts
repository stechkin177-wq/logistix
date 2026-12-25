const PAGE_MM: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], Letter: [216, 279] }

/** Размер листа из готовой страницы документа: сервер пишет его в @page. */
export function pageOf(html: string): { width: number; height: number } {
  const m = /@page\s*\{\s*size:\s*(A4|A5|Letter)(\s+landscape)?/.exec(html)
  const [w, h] = PAGE_MM[m?.[1] ?? 'A4'] ?? [210, 297]
  return m?.[2] ? { width: h, height: w } : { width: w, height: h }
}
