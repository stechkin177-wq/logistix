/** Обработка HTML шаблона на клиенте: только форма разметки, без изменения смысла (санитизирует сервер). */

const BLOCK = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'colgroup', 'col',
])

/** Разбор в инертный документ (DOMParser): скрипты не исполняются, картинки не грузятся. */
function parse(html: string): HTMLElement {
  return new DOMParser().parseFromString(`<!DOCTYPE html><html><body>${html}</body></html>`, 'text/html').body
}

/** Содержимое элемента как HTML: outerHTML без собственного открывающего и закрывающего тега. */
function inner(el: Element): string {
  const tag = el.tagName.toLowerCase()
  const outer = el.outerHTML
  return outer.slice(outer.indexOf('>') + 1, outer.length - tag.length - 3)
}

/**
 * Вывод визуального редактора -> разметка шаблона. Редактор обязан держать в ячейке абзац, поэтому
 * `<td><p>текст</p></td>`: одиночный абзац без атрибутов разворачивается обратно в `<td>текст</td>`, чтобы
 * ячейки не получали лишних отступов абзаца в печати и разметка оставалась такой, как её написали.
 */
export function cleanEditorHtml(html: string): string {
  const body = parse(html)
  for (const cell of Array.from(body.querySelectorAll('td, th'))) {
    const only = cell.children.length === 1 ? cell.children[0] : null
    const textOutside = Array.from(cell.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '')
    if (only && only.tagName === 'P' && only.attributes.length === 0 && !textOutside) {
      cell.replaceChildren(...Array.from(only.childNodes))
    }
  }
  // пустой абзац в конце редактор держит для курсора после таблицы; в шаблон он не нужен
  let last = body.lastChild
  while (last && last.nodeType === Node.ELEMENT_NODE && (last as Element).outerHTML === '<p></p>') {
    const prev = last.previousSibling
    last.remove()
    last = prev
  }
  return inner(body)
}

function openTag(el: Element): string {
  const shallow = el.cloneNode(false) as Element
  const html = shallow.outerHTML
  const close = `</${el.tagName.toLowerCase()}>`
  return html.endsWith(close) ? html.slice(0, -close.length) : html
}

function isBlock(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE && BLOCK.has((node as Element).tagName.toLowerCase())
}

function serializeInline(nodes: Node[]): string {
  const first = nodes[0]
  if (!first?.ownerDocument) return ''
  const box = first.ownerDocument.createElement('div')
  for (const n of nodes) box.appendChild(n.cloneNode(true))
  return inner(box).replace(/\s+/g, ' ').trim()
}

function formatChildren(parent: ParentNode, depth: number, out: string[]): void {
  const pad = '  '.repeat(depth)
  let inline: Node[] = []
  const flush = () => {
    const text = serializeInline(inline)
    if (text) out.push(pad + text)
    inline = []
  }
  for (const node of Array.from(parent.childNodes)) {
    if (!isBlock(node)) {
      if (node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.TEXT_NODE) inline.push(node)
      continue
    }
    flush()
    const hasBlockChildren = Array.from(node.childNodes).some(isBlock)
    if (hasBlockChildren) {
      out.push(pad + openTag(node))
      formatChildren(node, depth + 1, out)
      out.push(`${pad}</${node.tagName.toLowerCase()}>`)
    } else {
      out.push(pad + node.outerHTML)
    }
  }
  flush()
}

/** «Форматировать» в режиме разметки: каждый блок с новой строки, вложенность - отступом в два пробела. */
export function formatHtml(html: string): string {
  const out: string[] = []
  formatChildren(parse(html), 0, out)
  return out.join('\n')
}

/** Подсказка значений (Ctrl+Space): незакрытое `{{часть` прямо перед курсором. */
export function placeholderPrefix(text: string, caret: number): string | null {
  const before = text.slice(0, caret)
  const open = before.lastIndexOf('{{')
  if (open === -1) return null
  const part = before.slice(open + 2)
  return /^[\w.@]*$/.test(part) ? part : null
}
