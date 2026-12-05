import { Extension, Node, mergeAttributes, type Extensions } from '@tiptap/core'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import TextAlign from '@tiptap/extension-text-align'
import { BackgroundColor, Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style'
import StarterKit from '@tiptap/starter-kit'

/**
 * Набор узлов визуального редактора шаблона. Главное требование - разметка из режима «Показать разметку»
 * переживает возврат в визуальный режим: произвольные style/class, data-repeat (повтор строки по списку),
 * data-seal, colgroup с ширинами колонок, colspan/rowspan, атрибуты рамки таблицы. Значения {{...}} - обычный текст.
 */

type Attrs = Record<string, unknown>

/** Свойства style, которыми управляют отдельные атрибуты (выравнивание, интервал, отступ, шрифт, цвет). */
const BLOCK_MANAGED = ['text-align', 'line-height', 'margin-left']
const CELL_MANAGED = ['text-align']
const TEXT_MANAGED = ['color', 'background-color', 'font-family', 'font-size']

/** style без управляемых свойств: иначе одно и то же свойство окажется в двух атрибутах. */
export function stripStyle(style: string | null, managed: string[]): string | null {
  if (!style) return null
  const kept = style
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const colon = part.indexOf(':')
      if (colon <= 0) return false
      return !managed.includes(part.slice(0, colon).trim().toLowerCase())
    })
  return kept.length > 0 ? kept.join('; ') : null
}

function styleProp(el: HTMLElement, name: string): string | null {
  const value = el.style.getPropertyValue(name)
  return value ? value : null
}

const plain = (name: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => el.getAttribute(name),
  renderHTML: (attrs: Attrs) => (attrs[name] ? { [name]: attrs[name] } : {}),
})

const rawStyle = (managed: string[]) => ({
  default: null,
  parseHTML: (el: HTMLElement) => stripStyle(el.getAttribute('style'), managed),
  renderHTML: (attrs: Attrs) => (attrs.style ? { style: attrs.style } : {}),
})

const MARKUP = { class: plain('class'), 'data-repeat': plain('data-repeat'), 'data-seal': plain('data-seal') }

const KeepMarkup = Extension.create({
  name: 'keepMarkup',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          style: rawStyle(BLOCK_MANAGED),
          ...MARKUP,
          lineHeight: {
            default: null,
            parseHTML: (el: HTMLElement) => styleProp(el, 'line-height'),
            renderHTML: (attrs: Attrs) => (typeof attrs.lineHeight === 'string' && attrs.lineHeight ? { style: `line-height: ${attrs.lineHeight}` } : {}),
          },
          marginLeft: {
            default: null,
            parseHTML: (el: HTMLElement) => styleProp(el, 'margin-left'),
            renderHTML: (attrs: Attrs) => (typeof attrs.marginLeft === 'string' && attrs.marginLeft ? { style: `margin-left: ${attrs.marginLeft}` } : {}),
          },
        },
      },
      {
        types: ['tableCell', 'tableHeader'],
        attributes: { style: rawStyle(CELL_MANAGED), ...MARKUP },
      },
      {
        types: ['bulletList', 'orderedList', 'listItem', 'table', 'tableRow', 'div'],
        attributes: { style: rawStyle([]), ...MARKUP },
      },
      {
        types: ['textStyle'],
        attributes: { style: rawStyle(TEXT_MANAGED), class: plain('class'), 'data-repeat': plain('data-repeat') },
      },
    ]
  },
})

/** Стили на b/strong/i/em/u/s (`<b style="font-size:13pt">`) тоже читаются: кегль и цвет не теряются. */
const DocTextStyle = TextStyle.extend({
  parseHTML() {
    const tags = ['b', 'strong', 'i', 'em', 'u', 's']
    return [
      ...(this.parent?.() ?? []),
      ...tags.map((tag) => ({ tag: `${tag}[style]`, consuming: false, getAttrs: () => ({}) })),
    ]
  },
})

type ColSpec = Record<string, string>

function readCols(table: HTMLElement): ColSpec[] | null {
  const cols = Array.from(table.querySelectorAll(':scope > colgroup > col'))
  if (cols.length === 0) return null
  return cols.map((col) => Object.fromEntries(Array.from(col.attributes).map((a) => [a.name, a.value])))
}

/** Таблица: свой colgroup (ширины колонок в процентах) и атрибуты рамки; автоматический colgroup редактора не пишется. */
const DocTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      cols: { default: null, parseHTML: (el: HTMLElement) => readCols(el), renderHTML: () => ({}) },
      border: plain('border'),
      cellpadding: plain('cellpadding'),
      cellspacing: plain('cellspacing'),
      width: plain('width'),
      align: plain('align'),
    }
  },
  renderHTML({ node, HTMLAttributes }) {
    const cols = node.attrs.cols as ColSpec[] | null
    const attrs = mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)
    if (cols && cols.length > 0) {
      return ['table', attrs, ['colgroup', {}, ...cols.map((col) => ['col', col])], ['tbody', 0]]
    }
    return ['table', attrs, ['tbody', 0]]
  },
})

/** Ширина колонки живёт в colgroup таблицы; в ячейке её не дублируем. */
const cellExtras = { colwidth: { default: null, rendered: false } }
const DocCell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...cellExtras } } })
const DocHeader = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...cellExtras } } })

/** Блок `<div>` (в том числе с data-repeat): без него содержимое разошлось бы по абзацам и атрибуты потерялись. */
const Div = Node.create({
  name: 'div',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML() {
    return [{ tag: 'div' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', HTMLAttributes, 0]
  },
})

/** Картинка внутри текста (логотип в колонтитуле, data:image/*). */
const InlineImage = Node.create({
  name: 'image',
  inline: true,
  group: 'inline',
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: plain('src'), alt: plain('alt'), width: plain('width'), height: plain('height'), style: plain('style'), class: plain('class') }
  },
  parseHTML() {
    return [{ tag: 'img[src]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['img', HTMLAttributes]
  },
})

export function editorExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      code: false,
      codeBlock: false,
      blockquote: false,
      horizontalRule: false,
      link: {
        openOnClick: false,
        autolink: false,
        protocols: ['http', 'https', 'mailto'],
        HTMLAttributes: { target: null, rel: null },
      },
    }),
    DocTextStyle,
    FontFamily,
    FontSize,
    Color,
    BackgroundColor,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    DocTable.configure({ resizable: false }),
    TableRow,
    DocCell,
    DocHeader,
    Div,
    InlineImage,
    KeepMarkup,
  ]
}
