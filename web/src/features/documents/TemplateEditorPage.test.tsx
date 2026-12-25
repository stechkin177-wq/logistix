import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CATALOG, makeChecklist, makeSeal, makeTemplate, makeTemplateDetail, makeVersion } from '../../test/documents'
import type { MockCall } from '../../test/fetchMock'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'
import { printer } from './print'
import type { DocTemplateDetail } from './types'

const URL_ = '/settings/document-templates/5'
const PREVIEW_HTML = '<!DOCTYPE html><html><body><p>Данные для CMR к заказу ORD-2026-00005</p></body></html>'
const LONG = { timeout: 4000 }

/** Сервер шаблона: GET отдаёт текущее состояние, PATCH применяет тело и отвечает новым объектом. */
function routes(over: Partial<DocTemplateDetail> = {}, extra: MockRoutes = [], pdf = false): MockRoutes {
  let current = makeTemplateDetail(over)
  return [
    ...extra,
    ['GET', '/api/documents/templates/5/', () => ({ body: current })],
    ['PATCH', '/api/documents/templates/5/', (c: MockCall) => { current = { ...current, ...(c.body as object) }; return { body: current } }],
    ['GET', /^\/api\/documents\/templates\/placeholders\/\?/, { body: CATALOG }],
    ['POST', '/api/documents/templates/5/preview/', { body: { html: PREVIEW_HTML, missing: ['order.number'] } }],
    ['POST', '/api/documents/templates/checklist/', { body: makeChecklist() }],
    ['GET', '/api/documents/templates/5/versions/', { body: [] }],
    ['GET', '/api/documents/capabilities/', { body: { pdf_available: pdf } }],
    ['GET', '/api/documents/templates/', { body: [makeTemplate({ id: 5, kind: 'cmr', name: 'Данные для CMR' })] }],
  ]
}

const patches = (calls: MockCall[]) => calls.filter((c) => c.method === 'PATCH').map((c) => c.body as Record<string, unknown>)
const previews = (calls: MockCall[]) => calls.filter((c) => c.method === 'POST' && c.path === '/api/documents/templates/5/preview/')

async function open(r: MockRoutes = routes(), session?: Parameters<typeof loggedIn>[1]) {
  const m = loggedIn(r, session)
  const view = renderApp(URL_)
  await screen.findByRole('heading', { name: 'Данные для CMR' }, { timeout: 8000 })
  return { m, ...view }
}

async function pickValue(group: string, item: string) {
  const toolbar = screen.getByRole('toolbar', { name: 'Оформление текста' })
  await userEvent.click(within(toolbar).getByRole('button', { name: 'Значение' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: group }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

beforeEach(() => {
  // в jsdom нет раскладки: ProseMirror спрашивает координаты при прокрутке к курсору
  const rect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect
  const list = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () { /* пусто */ } }) as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = rect
  Range.prototype.getClientRects = list
  Element.prototype.scrollIntoView = vi.fn()
  document.elementFromPoint = () => null
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Редактор шаблона: загрузка, правка, сохранение', () => {
  it('показывает название, вид, текст документа и предпросмотр сервера в iframe', async () => {
    const { m } = await open()
    expect(screen.getByLabelText(/Название/)).toHaveValue('Данные для CMR')
    expect(screen.getByLabelText('Вид документа')).toHaveValue('cmr')
    expect(await screen.findByText(/Данные для CMR к заказу \{\{order\.number\}\}/)).toBeInTheDocument()
    const frame = await screen.findByTitle('Предпросмотр документа')
    await waitFor(() => { expect(frame.getAttribute('srcdoc')).toBe(PREVIEW_HTML) })
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
    expect(screen.getByText('Нет тестовых данных для: order.number')).toBeInTheDocument()
    const body = previews(m.calls)[0]!.body as Record<string, unknown>
    expect(body).toMatchObject({ kind: 'cmr', body_html: makeTemplateDetail().body_html, seals: [] })
    expect(m.calls.some((c) => c.path === '/api/documents/templates/placeholders/?kind=cmr&language=ru')).toBe(true)
  })

  it('правка названия: индикатор несохранённых изменений, PATCH только изменённого поля', async () => {
    const { m } = await open()
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/Название/), ' (Турция)')
    expect(screen.getByText('Есть несохранённые изменения')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(patches(m.calls)).toEqual([{ name: 'Данные для CMR (Турция)' }]) })
    await waitFor(() => { expect(screen.queryByText('Есть несохранённые изменения')).not.toBeInTheDocument() })
  })

  it('пустое название не сохраняется', async () => {
    const { m } = await open()
    await userEvent.clear(screen.getByLabelText(/Название/))
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    expect(await screen.findByText('Обязательное поле')).toBeInTheDocument()
    expect(patches(m.calls)).toEqual([])
  })

  it('ошибка сервера при сохранении показывается текстом сервера', async () => {
    const r = routes({}, [['PATCH', '/api/documents/templates/5/', { status: 400, body: { detail: 'Текст документа больше 500 КБ.', code: 'invalid' } }]])
    await open(r)
    await userEvent.type(screen.getByLabelText(/Название/), '!')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    expect(await screen.findByText('Текст документа больше 500 КБ.')).toBeInTheDocument()
  })

  it('меню «Значение»: группа -> значение вставляет {{путь}}; уходит в предпросмотр и в сохранение', async () => {
    const { m } = await open()
    await screen.findByText(/Данные для CMR к заказу/)
    const before = previews(m.calls).length
    await pickValue('Клиент', 'Название: клиент')
    await waitFor(() => { expect(previews(m.calls).length).toBeGreaterThan(before) }, LONG)
    expect((previews(m.calls).at(-1)!.body as { body_html: string }).body_html).toContain('{{client.name}}')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(patches(m.calls)).toHaveLength(1) })
    expect(Object.keys(patches(m.calls)[0]!)).toEqual(['body_html'])
    expect(patches(m.calls)[0]!.body_html).toContain('{{client.name}}')
  })

  it('«Таблицы»: вставка таблицы с повтором строки data-repeat', async () => {
    const { m } = await open()
    await screen.findByText(/Данные для CMR к заказу/)
    const toolbar = screen.getByRole('toolbar', { name: 'Оформление текста' })
    await userEvent.click(within(toolbar).getByRole('button', { name: 'Значение' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Таблицы \(списки/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Точки маршрута рейса' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Вставить таблицу с повтором строк' }))
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(patches(m.calls)).toHaveLength(1) })
    const html = String(patches(m.calls)[0]!.body_html)
    expect(html).toContain('<tr data-repeat="trip.stops"><td>{{city}}</td><td>{{date}}</td></tr>')
    expect(html).toContain('<th>Город</th>')
  })

  it('кнопка «Предпросмотр» запрашивает предпросмотр сразу; «Скрыть предпросмотр» убирает iframe', async () => {
    const { m } = await open()
    await waitFor(() => { expect(previews(m.calls).length).toBe(1) })
    await userEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }))
    await waitFor(() => { expect(previews(m.calls).length).toBe(2) })
    await userEvent.click(screen.getByRole('button', { name: 'Скрыть предпросмотр' }))
    expect(screen.queryByTitle('Предпросмотр документа')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Показать предпросмотр' }))
    expect(screen.getByTitle('Предпросмотр документа')).toBeInTheDocument()
  })
})

describe('Редактор шаблона: чеклист, вкладки, разметка', () => {
  it('чеклист: бейдж «не хватает», пункты, «дописать» добавляет значение в текст', async () => {
    const { m } = await open()
    await userEvent.click(await screen.findByRole('button', { name: /Что должно быть в документе/ }))
    expect(screen.getByText('не хватает: 1')).toBeInTheDocument()
    expect(screen.getByText('Отправитель')).toBeInTheDocument()
    expect(screen.getByText('Графа 2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Дописать: Отправитель' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Дописать: Получатель' }))
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(String(patches(m.calls)[0]?.body_html)).toContain('{{order.consignee}}') })
    expect(m.calls.find((c) => c.path === '/api/documents/templates/checklist/')?.body).toMatchObject({ kind: 'cmr', header_html: '', footer_html: '' })
  })

  it('все пункты на месте - бейдж «всё на месте»', async () => {
    await open(routes({}, [['POST', '/api/documents/templates/checklist/', { body: makeChecklist({ ok_count: 2, items: [] , total: 2 }) }]]))
    expect(await screen.findByText('всё на месте')).toBeInTheDocument()
  })

  it('подвкладки колонтитулов и вкладка «Стили»: правки уходят своими полями', async () => {
    const { m } = await open()
    await userEvent.click(screen.getByRole('button', { name: 'Верхний колонтитул' }))
    expect(await screen.findByRole('textbox', { name: 'Верхний колонтитул' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Стили' }))
    const css = screen.getByRole('textbox', { name: 'CSS документа' })
    fireEvent.change(css, { target: { value: 'td { font-size: 9pt }' } })
    expect(screen.getByText('Применяется поверх базовых стилей печати')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(patches(m.calls)).toEqual([{ css: 'td { font-size: 9pt }' }]) })
  })

  it('режим разметки: data-repeat переживает возврат в визуальный режим и правку', async () => {
    const { m } = await open()
    await screen.findByText(/Данные для CMR к заказу/)
    await userEvent.click(screen.getByRole('button', { name: 'Показать разметку' }))
    const code = await screen.findByRole('textbox', { name: 'Разметка: Текст документа' })
    expect((code as HTMLTextAreaElement).value).toContain('<table style="width:100%">\n')
    fireEvent.change(code, {
      target: {
        value: '<p>Маршрут</p><table style="width:100%"><colgroup><col style="width:30%"><col></colgroup>'
          + '<tr><th>Город</th><th>Дата</th></tr><tr data-repeat="trip.stops"><td style="width:30%">{{city}}</td><td>{{date}}</td></tr></table>',
      },
    })
    expect(screen.getByRole('button', { name: 'Форматировать' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: /Переносить строки/ })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Вернуться к тексту' }))
    expect(await screen.findByText('{{city}}')).toBeInTheDocument()
    // правка в визуальном режиме: HTML собирается заново из узлов редактора
    await pickValue('Документ', 'Номер документа')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(patches(m.calls)).toHaveLength(1) })
    const html = String(patches(m.calls)[0]!.body_html)
    expect(html).toMatch(/<tr data-repeat="trip\.stops"><td style="width: 30%;">\{\{city\}\}<\/td><td>\{\{date\}\}(\{\{doc\.number\}\})?<\/td><\/tr>/)
    expect(html).not.toMatch(/<p><\/p>$/)
    expect(html).toContain('<colgroup><col style="width: 30%;"><col></colgroup>')
    expect(html).toContain('{{doc.number}}')
  })

  it('режим разметки: «Форматировать» раскладывает по строкам, Ctrl+Space подсказывает значения', async () => {
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Показать разметку' }))
    const code = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Разметка: Текст документа' })
    fireEvent.change(code, { target: { value: '<table><tr><td>Клиент {{cli' } })
    code.setSelectionRange(code.value.length, code.value.length)
    fireEvent.keyDown(code, { key: ' ', code: 'Space', ctrlKey: true })
    const box = await screen.findByRole('listbox', { name: 'Подсказка значений' })
    await userEvent.click(within(box).getByRole('option', { name: /Название: клиент/ }))
    await waitFor(() => { expect(code.value).toBe('<table><tr><td>Клиент {{client.name}}') })
    fireEvent.change(code, { target: { value: '<table><tr><td>1</td></tr></table>' } })
    await userEvent.click(screen.getByRole('button', { name: 'Форматировать' }))
    expect(code.value).toBe('<table>\n  <tbody>\n    <tr>\n      <td>1</td>\n    </tr>\n  </tbody>\n</table>')
  })

  it('вкладка «Страница»: формат, ориентация, поля, шаблон по умолчанию', async () => {
    const { m } = await open()
    await userEvent.click(screen.getByRole('tab', { name: 'Страница' }))
    await userEvent.selectOptions(screen.getByLabelText('Формат'), 'A5')
    await userEvent.click(screen.getByRole('switch', { name: 'Альбомная' }))
    const top = screen.getByLabelText('Сверху, мм')
    await userEvent.clear(top)
    await userEvent.type(top, '25')
    await userEvent.click(screen.getByRole('switch', { name: /Шаблон по умолчанию/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(patches(m.calls)).toHaveLength(1) })
    expect(patches(m.calls)[0]).toEqual({
      is_active: false,
      page: { size: 'A5', landscape: true, margin_top_mm: 25, margin_right_mm: 15, margin_bottom_mm: 20, margin_left_mm: 20 },
    })
    await waitFor(() => {
      const last = previews(m.calls).at(-1)!.body as { page: { size: string } }
      expect(last.page.size).toBe('A5')
    }, LONG)
  })
})

describe('Редактор шаблона: печати и история', () => {
  it('печати: пусто, загрузка PNG, правка координат, удаление', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:seal')
    URL.revokeObjectURL = vi.fn()
    const seal = makeSeal({ id: 7, name: 'stamp' })
    const { m } = await open(routes({}, [
      ['POST', '/api/documents/templates/5/seals/', { status: 201, body: seal }],
      ['PATCH', '/api/documents/templates/5/seals/7/', (c: MockCall) => ({ body: { ...seal, ...(c.body as object) } })],
      ['DELETE', '/api/documents/templates/5/seals/7/', { status: 204 }],
      ['GET', '/api/documents/templates/5/seals/7/image/', { body: 'png' }],
    ]))
    await userEvent.click(screen.getByRole('tab', { name: 'Печати' }))
    expect(screen.getByText('Печатей нет')).toBeInTheDocument()
    expect(screen.getByText('Место печати задаётся здесь')).toBeInTheDocument()
    await userEvent.upload(screen.getByLabelText('Файл печати'), new File(['png'], 'stamp.png', { type: 'image/png' }))
    expect(await screen.findByDisplayValue('stamp')).toBeInTheDocument()
    const form = m.calls.find((c) => c.method === 'POST' && c.path === '/api/documents/templates/5/seals/')!.body as FormData
    expect(form.get('file')).toBeInstanceOf(File)
    expect(form.get('enabled_default')).toBe('true')
    const x = screen.getByLabelText('Слева, мм')
    await userEvent.clear(x)
    await userEvent.type(x, '50')
    await userEvent.tab()
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH' && c.path.includes('/seals/7/'))?.body).toEqual({ x_mm: 50 }) })
    // предпросмотр показывает печати шаблона
    await waitFor(() => { expect((previews(m.calls).at(-1)!.body as { seals: number[] }).seals).toEqual([7]) }, LONG)
    await userEvent.click(screen.getByRole('button', { name: 'Удалить печать: stamp' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Удалить' }))
    expect(await screen.findByText('Печатей нет')).toBeInTheDocument()
    expect(m.count('DELETE', '/api/documents/templates/5/seals/7/')).toBe(1)
  })

  it('печать больше 1 МБ не отправляется', async () => {
    const { m } = await open()
    await userEvent.click(screen.getByRole('tab', { name: 'Печати' }))
    const big = new File([new Uint8Array(1024 * 1024 + 1)], 'big.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Файл печати'), big)
    expect(await screen.findByText('Файл печати больше 1 МБ')).toBeInTheDocument()
    expect(m.calls.some((c) => c.path.endsWith('/seals/'))).toBe(false)
  })

  it('история: пустая - подсказка; версия возвращается и содержимое заменяется', async () => {
    const restored = makeTemplateDetail({ body_html: '<p>Старая редакция {{doc.number}}</p>' })
    const { m } = await open(routes({}, [
      ['GET', '/api/documents/templates/5/versions/', { body: [makeVersion({ number: 2, is_current: true }), makeVersion({ id: 20, number: 1, is_current: false, is_starter: true })] }],
      ['POST', '/api/documents/templates/5/versions/1/restore/', { body: restored }],
    ]))
    await userEvent.click(screen.getByRole('tab', { name: 'История' }))
    expect(await screen.findByText('Версия 2')).toBeInTheDocument()
    expect(screen.getByText('стартовая')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Вернуть версию 2' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Вернуть версию 1' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Вернуть' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path.endsWith('/versions/1/restore/'))).toBe(true) })
    await userEvent.click(screen.getByRole('tab', { name: 'Тексты' }))
    expect(await screen.findByText(/Старая редакция/)).toBeInTheDocument()
    expect(screen.queryByText('Есть несохранённые изменения')).not.toBeInTheDocument()
  })

  it('история без версий', async () => {
    await open()
    await userEvent.click(screen.getByRole('tab', { name: 'История' }))
    expect(await screen.findByText('Версий пока нет')).toBeInTheDocument()
  })
})

describe('Редактор шаблона: PDF, права, уход со страницы', () => {
  it('без серверного PDF «Скачать PDF» печатает вёрстку предпросмотра в скрытом iframe', async () => {
    const print = vi.spyOn(printer, 'print').mockImplementation(() => undefined)
    const { m } = await open()
    await userEvent.click(screen.getByRole('button', { name: 'Скачать PDF' }))
    await waitFor(() => { expect(print).toHaveBeenCalledTimes(1) })
    const win = print.mock.calls[0]![0]
    expect(win.document.body.textContent).toContain('Данные для CMR к заказу ORD-2026-00005')
    expect(m.calls.some((c) => c.path.includes('format=pdf'))).toBe(false)
  })

  it('с серверным PDF скачивается файл; при сбое сервера - печать браузером', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const print = vi.spyOn(printer, 'print').mockImplementation(() => undefined)
    let fail = false
    const { m } = await open(routes({}, [
      ['POST', '/api/documents/templates/5/preview/?format=pdf', () => (fail
        ? { status: 503, body: { detail: '', code: 'pdf_unavailable' } }
        : { body: 'pdf', headers: { 'Content-Disposition': 'attachment; filename="cmr.pdf"' } })],
    ], true))
    await userEvent.click(screen.getByRole('button', { name: 'Скачать PDF' }))
    await waitFor(() => { expect(click).toHaveBeenCalledTimes(1) })
    expect(print).not.toHaveBeenCalled()
    expect(m.calls.find((c) => c.path === '/api/documents/templates/5/preview/?format=pdf')?.body).toMatchObject({ kind: 'cmr' })
    fail = true
    await userEvent.click(screen.getByRole('button', { name: 'Скачать PDF' }))
    await waitFor(() => { expect(print).toHaveBeenCalledTimes(1) })
  })

  it('без documents.update: только просмотр - сохранение отключено, панели инструментов нет', async () => {
    await open(routes(), { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'documents.update') } })
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
    expect(screen.getByLabelText(/Название/)).toBeDisabled()
    expect(screen.queryByRole('toolbar', { name: 'Оформление текста' })).not.toBeInTheDocument()
  })

  it('уход с несохранёнными правками просит подтверждение', async () => {
    const { router } = await open()
    await userEvent.type(screen.getByLabelText(/Название/), '!')
    await userEvent.click(screen.getByRole('link', { name: /К шаблонам/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/несохранённые изменения/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }))
    expect(router.state.location.pathname).toBe(URL_)
    await userEvent.click(screen.getByRole('link', { name: /К шаблонам/ }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти' }))
    await waitFor(() => { expect(router.state.location.pathname).toBe('/settings/document-templates') })
  })
})
