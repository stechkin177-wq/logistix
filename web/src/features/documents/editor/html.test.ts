import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { editorExtensions, stripStyle } from './extensions'
import { cleanEditorHtml, formatHtml, placeholderPrefix } from './html'

let editor: Editor | null = null
afterEach(() => { editor?.destroy(); editor = null })

/** HTML -> визуальный редактор -> HTML (как при возврате из режима разметки). */
function roundTrip(html: string): string {
  editor = new Editor({ extensions: editorExtensions(), content: html })
  return cleanEditorHtml(editor.getHTML())
}

describe('Визуальный редактор: разметка переживает возврат из режима кода', () => {
  it('data-repeat на строке, style на ячейках и таблице, colgroup с ширинами', () => {
    const out = roundTrip(
      '<table style="width:100%" border="0"><colgroup><col style="width:35%"><col></colgroup>'
      + '<tr><th>№</th><th>Наименование</th></tr>'
      + '<tr data-repeat="order.boxes"><td style="width:35%; border: 1px solid #000">{{number}}</td><td colspan="2">{{name}}</td></tr></table>',
    )
    expect(out).toContain('data-repeat="order.boxes"')
    expect(out).toContain('<colgroup><col style="width: 35%;"><col></colgroup>')
    expect(out).toContain('border="0"')
    expect(out).toMatch(/<td style="width: 35%; border: 1px solid [^"]+">\{\{number\}\}<\/td>/)
    expect(out).toContain('colspan="2"')
    expect(out).toContain('<th>№</th>')
    expect(out).not.toContain('colwidth')
  })

  it('выравнивание и интервал абзаца, кегль на <b>, data-repeat на div и li', () => {
    const out = roundTrip(
      '<p style="text-align:center; line-height: 1.5; color: red"><b style="font-size:13pt">Заголовок {{order.number}}</b></p>'
      + '<div data-repeat="trip.stops"><p>{{city}}</p></div><ul><li data-repeat="order.cargo"><p>{{name}}</p></li></ul>',
    )
    expect(out).toContain('text-align: center')
    expect(out).toContain('line-height: 1.5')
    expect(out).toContain('color: red')
    expect(out).toContain('font-size: 13pt')
    expect(out).toContain('{{order.number}}')
    expect(out).toContain('<div data-repeat="trip.stops">')
    expect(out).toContain('<li data-repeat="order.cargo">')
  })

  it('картинка data: и ссылка без лишних target/rel', () => {
    const out = roundTrip('<p><img src="data:image/png;base64,AAAA" style="width:30mm"> <a href="https://x.kz">сайт</a></p>')
    expect(out).toContain('<img src="data:image/png;base64,AAAA" style="width: 30mm;">')
    expect(out).toContain('<a href="https://x.kz">сайт</a>')
  })
})

describe('Утилиты разметки', () => {
  it('stripStyle убирает управляемые свойства', () => {
    expect(stripStyle('text-align:center; color: red', ['text-align'])).toBe('color: red')
    expect(stripStyle('text-align:center', ['text-align'])).toBeNull()
  })

  it('formatHtml расставляет блоки по строкам с отступами', () => {
    expect(formatHtml('<p>А</p><table><tbody><tr><td>1</td><td>{{x}}</td></tr></tbody></table>')).toBe(
      ['<p>А</p>', '<table>', '  <tbody>', '    <tr>', '      <td>1</td>', '      <td>{{x}}</td>', '    </tr>', '  </tbody>', '</table>'].join('\n'),
    )
  })

  it('placeholderPrefix находит незакрытое значение перед курсором', () => {
    expect(placeholderPrefix('Клиент {{client.na', 18)).toBe('client.na')
    expect(placeholderPrefix('{{a}} текст', 10)).toBeNull()
  })
})
