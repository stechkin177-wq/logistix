import { imagesReady, inertFrame } from './print'
import { pageOf } from './pageSize'

const MM_PX = 96 / 25.4
/** Предел площади холста в Safari на iPhone: длинный документ рисуется с меньшей чёткостью, но целиком. */
const MAX_CANVAS_PX = 16_000_000
const ATOMS = 'tr, p, h1, h2, h3, h4, li, img'

interface Box { top: number; bottom: number }

/** Где закончить страницу: не позже limit и не посередине строки таблицы, абзаца или картинки. */
export function breakAt(start: number, limit: number, atoms: Box[], forced: number[]): number {
  const page = forced.find((y) => y > start + 1 && y <= limit)
  if (page !== undefined) return page
  let y = limit
  for (;;) {
    const cut = atoms.filter((a) => a.top < y - 1 && a.bottom > y + 1 && a.bottom - a.top < limit - start)
    if (cut.length === 0) return y
    y = Math.min(...cut.map((a) => a.top))
    if (y <= start + 40) return limit
  }
}

/** Шапка таблицы, которую разорвал конец листа: повторяется на следующем. Слишком высокую не повторяем. */
export function headAt(start: number, tables: { head: Box; bottom: number }[], page: number): Box | null {
  const t = tables.find((x) => x.head.bottom <= start + 1 && x.bottom > start + 1)
  return t && t.head.bottom - t.head.top < page / 3 ? t.head : null
}

/** Настоящий файл PDF из готовой страницы документа, без сервера и без окна печати. Библиотеки грузятся по нажатию. */
async function make(html: string): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')])
  const page = pageOf(html)
  const pageW = Math.round(page.width * MM_PX)
  const pageH = Math.round(page.height * MM_PX)
  const frame = inertFrame(html, `position:fixed;left:-20000px;top:0;width:${String(pageW)}px;height:${String(pageH)}px;border:0`)
  if (!frame) throw new Error('no frame')
  try {
    const { doc } = frame
    await imagesReady(doc)
    const body = doc.body
    body.style.margin = '0'
    body.style.boxShadow = 'none'
    const height = Math.max(pageH, body.scrollHeight)
    const scale = Math.min(2, Math.sqrt(MAX_CANVAS_PX / (pageW * height)))
    const canvas = await html2canvas(body, { scale, backgroundColor: '#ffffff', width: pageW, height, windowWidth: pageW, windowHeight: height, logging: false })
    const pdf = new jsPDF({ unit: 'mm', format: [page.width, page.height], orientation: page.width > page.height ? 'landscape' : 'portrait', compress: true })
    const sheet = document.createElement('canvas')
    sheet.width = Math.round(pageW * scale)
    sheet.height = Math.round(pageH * scale)
    const ctx = sheet.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    const put = (from: number, to: number, at: number) => {
      const h = (to - from) * scale
      if (h > 0) ctx.drawImage(canvas, 0, from * scale, canvas.width, h, 0, at * scale, sheet.width, h)
    }
    const add = (first: boolean) => {
      if (!first) pdf.addPage()
      pdf.addImage(sheet.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, page.width, page.height)
    }
    const clear = () => { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, sheet.width, sheet.height) }
    if (height <= pageH + 2) {
      clear()
      put(0, pageH, 0)
      add(true)
      return pdf.output('blob')
    }
    // несколько листов: поля и колонтитулы повторяются на каждом, как при печати
    const top = doc.querySelector('.sheet-top')?.getBoundingClientRect().height ?? 0
    const bottom = doc.querySelector('.sheet-bottom')?.getBoundingClientRect().height ?? 0
    const box = (el: Element): Box => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom } }
    const atoms = Array.from(doc.querySelectorAll('.sheet')).flatMap((s) => Array.from(s.querySelectorAll(ATOMS))).map(box)
    const forced = Array.from(doc.querySelectorAll('.page-break')).map((el) => box(el).bottom)
    const tables = Array.from(doc.querySelectorAll<HTMLTableElement>('.sheet table:not(.sheet-frame)')).flatMap((el) => (el.tHead ? [{ head: box(el.tHead), bottom: box(el).bottom }] : []))
    const end = height - bottom
    for (let start = top; start < end - 1;) {
      const head = start === top ? null : headAt(start, tables, pageH)
      const headH = head ? head.bottom - head.top : 0
      const limit = start + pageH - top - bottom - headH
      const stop = limit >= end && !forced.some((y) => y > start + 1 && y < end - 1) ? end : breakAt(start, Math.min(limit, end), atoms, forced)
      clear()
      put(0, top, 0)
      if (head) put(head.top, head.bottom, top)
      put(start, stop, top + headH)
      put(end, height, pageH - bottom)
      add(start === top)
      start = stop
    }
    return pdf.output('blob')
  } finally {
    frame.remove()
  }
}

/** Вынесено отдельно, чтобы тесты могли подменить рисование (в jsdom холста нет). */
export const pdfMaker = { make }
