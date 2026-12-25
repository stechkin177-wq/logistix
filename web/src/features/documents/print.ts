/**
 * Печать готовой страницы документа браузером («Скачать PDF» без серверного PDF): вёрстка A4 переносится в скрытый
 * iframe, у него вызывается печать, пользователь сохраняет как PDF. Скрипты не исполняются: страница разбирается
 * в инертный документ (DOMParser), а iframe - sandbox без allow-scripts.
 */
export const printer = {
  /** Вынесено отдельно, чтобы тесты могли подменить вызов печати (в jsdom её нет). */
  print(win: Window): void {
    win.focus()
    win.print()
  },
}

const IMAGE_WAIT_MS = 1500

/** Картинки (печати, логотип) должны успеть отрисоваться, иначе на листе окажутся пустые места. */
export function imagesReady(doc: Document): Promise<void> {
  const pending = Array.from(doc.images).filter((img) => !img.complete)
  if (pending.length === 0) return Promise.resolve()
  const loaded = Promise.all(pending.map((img) => new Promise<void>((resolve) => {
    img.addEventListener('load', () => { resolve() }, { once: true })
    img.addEventListener('error', () => { resolve() }, { once: true })
  })))
  return Promise.race([loaded.then(() => undefined), new Promise<void>((resolve) => { setTimeout(resolve, IMAGE_WAIT_MS) })])
}

/** Страница документа в невидимом iframe без скриптов (для печати и сборки PDF). */
export function inertFrame(html: string, style: string): { win: Window; doc: Document; remove: () => void } | null {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = style
  document.body.appendChild(frame)
  const win = frame.contentWindow
  const doc = frame.contentDocument
  if (!win || !doc) {
    frame.remove()
    return null
  }
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  doc.replaceChild(doc.importNode(parsed.documentElement, true), doc.documentElement)
  return { win, doc, remove: () => { frame.remove() } }
}

export function printHtml(html: string): void {
  const frame = inertFrame(html, 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden')
  if (!frame) return
  const { win, doc, remove: cleanup } = frame
  win.addEventListener('afterprint', cleanup, { once: true })
  // afterprint приходит не во всех браузерах: iframe убирается и по таймеру
  setTimeout(cleanup, 60_000)
  void imagesReady(doc).then(() => {
    try {
      printer.print(win)
    } catch {
      cleanup()
    }
  })
}
