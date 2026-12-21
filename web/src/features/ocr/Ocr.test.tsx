import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'
import { MAX_PDF_BYTES, prepareErrorKey, prepareUpload, shrinkImage } from './image'
import { ImageViewer } from './ImageViewer'

const ALL_OCR_AND_FINANCE = ['ocr.view', 'ocr.create', 'ocr.update', 'ocr.delete', 'ocr.manage', 'finance.view', 'finance.create']
const TYPES = [
  { id: 1, code: 'fuel_receipt', name: 'Чек АЗС', handler: 'receipt', driver_visible: true, is_active: true, sort_order: 10, used: 1 },
  { id: 2, code: 'report_sheet', name: 'Рукописный отчётный лист', handler: 'sheet', driver_visible: true, is_active: true, sort_order: 20, used: 0 },
  { id: 3, code: 'other', name: 'Другое', handler: 'generic', driver_visible: true, is_active: true, sort_order: 30, used: 0 },
]
const OCR_MODULES = { modules: ['documents', 'ocr', 'drivers'], permissions: ['ocr.view', 'ocr.update', 'ocr.manage', 'drivers.view'] }
/** Ответ «документы по рейсам»: одна карточка с переданными документами. */
const byTrip = (docs: Record<string, unknown>[]): ['GET', RegExp, { body: unknown }] => ['GET', /^\/api\/ocr\/documents\/by-trip\//, {
  body: {
    count: docs.length > 0 ? 1 : 0,
    results: docs.length > 0 ? [{ trip: docs[0]?.trip ?? null, trip_number: docs[0]?.trip_number ?? '', route: docs[0]?.route ?? '', driver: docs[0]?.driver ?? null, driver_name: docs[0]?.driver_name ?? '', vehicle: null, vehicle_plate: docs[0]?.vehicle_plate ?? '', pending: docs.filter((d) => d.source === 'driver_app' && d.reviewed_at == null).length, documents: docs }] : [],
  },
}]
const TYPES_ROUTE: ['GET', string, { body: unknown }] = ['GET', '/api/ocr/doc-types/', { body: TYPES }]
const DOC = {
  id: 5, doc_type: 'fuel_receipt', doc_type_name: 'Чек АЗС', vehicle: null, vehicle_plate: '', route: '', review: {}, archived_at: null, driver_archived_at: null, status: 'done', engine: 'ocr_space', original_name: 'check.jpg', size: 1000, has_file: true,
  text: 'ИТОГО 37355,00', fields: { date: '2026-11-18', amount: '37355', liters: '120.5', fuel_type: 'diesel', plate: '886AIA14' },
  error: '', uploaded_by_name: 'Админ', source: 'office', trip: null, trip_number: '', driver: null, driver_name: '', reviewed_at: null, created_at: '2026-11-18T10:00:00Z', processed_at: '2026-11-18T10:00:01Z',
}
const SETTINGS = {
  engine: 'ocr_space', auto_fallback: true, has_google_vision_key: false, has_ocr_space_key: true, tesseract_available: false, storage_configured: false,
  has_gemini_key: true, handwriting_enabled: true, handwriting_crosscheck: false, handwriting_model: 'gemini-3.5-flash-lite', handwriting_check_model: '', google_used: 0, google_limit: 900,
  engines: [{ code: 'gemini', label: 'Google Gemini' }, { code: 'ocr_space', label: 'OCR.space' }, { code: 'google_vision', label: 'Google Cloud Vision' }, { code: 'tesseract', label: 'Tesseract' }],
}

describe('Распознавание документов', () => {
  it('список и правка найденных полей в карточке', async () => {
    const m = loggedIn(
      [
        TYPES_ROUTE,
        byTrip([DOC]),
        ['PATCH', '/api/ocr/documents/5/', { body: DOC }],
      ],
      { session: OCR_MODULES },
    )
    renderApp('/reports?tab=docs')
    await userEvent.click(await screen.findByTestId('ocr-trip'))
    await userEvent.click(await screen.findByRole('button', { name: /^Чек АЗС/ }))
    const liters = await screen.findByLabelText('Литры')
    expect(liters).toHaveValue('120.5')
    expect(screen.getByLabelText('Вид топлива')).toHaveValue('diesel')
    await userEvent.clear(liters)
    await userEvent.type(liters, '100')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PATCH')).toBe(true) })
    const body = m.calls.find((c) => c.method === 'PATCH')?.body as { fields: Record<string, string>; doc_type: string }
    expect(body.doc_type).toBe('fuel_receipt')
    expect(body.fields.liters).toBe('100')
  })

  it('настройки: ключи не показываются, сохранение отправляет выбранный движок', async () => {
    const m = loggedIn(
      [
        TYPES_ROUTE,
        ['GET', '/api/ocr/settings/', { body: SETTINGS }],
        ['PUT', '/api/ocr/settings/', { body: SETTINGS }],
      ],
      { session: OCR_MODULES },
    )
    renderApp('/settings/ocr')
    expect((await screen.findAllByText('Ключ сохранён. Оставьте пустым, чтобы не менять.')).length).toBeGreaterThan(0)
    await userEvent.selectOptions(screen.getByLabelText('Основной движок'), 'google_vision')
    await userEvent.type(screen.getByLabelText('Ключ Google Cloud Vision'), 'GV-1')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PUT')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ engine: 'google_vision', google_vision_key: 'GV-1', ocr_space_key: '' })
  })

  it('PDF уходит как есть, больше 4 МБ - понятная ошибка', async () => {
    const pdf = new File(['%PDF-1.4'], 'list.pdf', { type: 'application/pdf' })
    const out = await prepareUpload(pdf)
    expect(out.blob).toBe(pdf)
    expect(out.name).toBe('list.pdf')
    const big = new File([new Uint8Array(MAX_PDF_BYTES + 1)], 'big.pdf', { type: 'application/pdf' })
    await expect(prepareUpload(big)).rejects.toThrow('pdf_too_large')
    expect(prepareErrorKey(new Error('pdf_too_large'))).toBe('ocr.pdfTooLarge')
  })

  it('малое фото идёт без пережатия', async () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    const out = await shrinkImage(file)
    expect(out.blob).toBe(file)
    expect(out.name).toBe('a.png')
  })
})

describe('Рукописный лист', () => {
  const SHEET_DOC = {
    ...DOC,
    id: 9, doc_type: 'report_sheet', doc_type_name: 'Рукописный отчётный лист', engine: 'gemini', original_name: 'sheet.jpg', fields: {}, text: '',
    sheet: {
      page_type: 'main', models: ['gemini-3.7-flash', 'gemini-3.5-flash'], notes: ['Проверьте строки с фото'],
      raw: { header: { driver: 'Иванов', end_odometer_km: '104500' }, fuel_tractor: [{ liters: '120', price: '310', amount: '40000' }] },
      flags: { 'fuel_tractor[0].liters': ['Литры x цена = 37200, а сумма 40000'] },
      alt: { 'fuel_tractor[0].liters': '126' },
    },
  }

  it('карточка показывает прочитанное, подсвечивает сомнительное и расхождение второго чтения', async () => {
    loggedIn([TYPES_ROUTE, byTrip([SHEET_DOC])], { session: OCR_MODULES })
    renderApp('/reports?tab=docs')
    await userEvent.click(await screen.findByTestId('ocr-trip'))
    await userEvent.click(await screen.findByRole('button', { name: /^Рукописный отчётный лист/ }))
    const view = await screen.findByTestId('sheet-view')
    expect(view).toHaveTextContent('Иванов')
    expect(view).toHaveTextContent('Литры x цена = 37200, а сумма 40000')
    expect(view).toHaveTextContent('второе чтение: 126')
    expect(view).toHaveTextContent('Проверьте строки с фото')
    expect(view.querySelectorAll('[data-flagged="true"]')).toHaveLength(1)
    expect(screen.queryByLabelText('Литры')).not.toBeInTheDocument() // полей чека у листа нет
  })

  it('настройки: Gemini в списке движков, одна модель, лишних кнопок нет', async () => {
    const m = loggedIn(
      [
        TYPES_ROUTE,
        ['GET', '/api/ocr/settings/', { body: SETTINGS }],
        ['PUT', '/api/ocr/settings/', { body: SETTINGS }],
        ['POST', '/api/ocr/settings/test/', { body: { results: { gemini: { ok: true, error: '' }, ocr_space: { ok: false, error: 'нет ключа' } } } }],
      ],
      { session: OCR_MODULES },
    )
    renderApp('/settings/ocr')
    const engine = await screen.findByLabelText('Основной движок')
    expect(within(engine).getByRole('option', { name: 'Google Gemini' })).toBeInTheDocument()
    for (const gone of ['Проверить Gemini', 'Показать доступные модели', 'Проверить все доступные']) expect(screen.queryByRole('button', { name: gone })).not.toBeInTheDocument()
    await userEvent.selectOptions(engine, 'gemini')
    await userEvent.click(screen.getByRole('button', { name: 'Проверить движки' }))
    expect(await screen.findByText('Google Gemini: работает')).toBeInTheDocument()
    expect(screen.getByText('OCR.space: нет ключа')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Ключ Gemini'), 'AIza-1')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PUT')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ engine: 'gemini', gemini_key: 'AIza-1', handwriting_model: 'gemini-3.5-flash-lite', handwriting_crosscheck: false })
  })

  it('настройки: типы документов добавляются и отключаются для водителя', async () => {
    const m = loggedIn(
      [
        TYPES_ROUTE,
        ['GET', '/api/ocr/settings/', { body: SETTINGS }],
        ['POST', '/api/ocr/doc-types/', { status: 201, body: { ...TYPES[2], id: 9, code: 't1', name: 'Акт' } }],
        ['PATCH', '/api/ocr/doc-types/3/', { body: TYPES[2] }],
      ],
      { session: OCR_MODULES },
    )
    renderApp('/settings/ocr')
    await userEvent.type(await screen.findByLabelText('Новый тип документа'), 'Акт')
    await userEvent.click(screen.getByRole('button', { name: 'Добавить тип' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/ocr/doc-types/')?.body).toEqual({ name: 'Акт', handler: 'generic', driver_visible: true }) })
    const rows = await screen.findAllByTestId('doctype-row')
    await userEvent.click(within(rows[2] as HTMLElement).getByLabelText('Показывать водителю'))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ driver_visible: false }) })
  })

  it('документ водителя: рейс и водитель в списке, офис отмечает проверенным', async () => {
    const FROM_DRIVER = { ...DOC, id: 31, original_name: 'driver.jpg', source: 'driver_app', trip: 4, trip_number: 'ORD-1-1', driver: 1, driver_name: 'Иванов Иван' }
    const m = loggedIn(
      [
        TYPES_ROUTE,
        byTrip([FROM_DRIVER]),
        ['POST', '/api/ocr/documents/31/review/', { body: { ...FROM_DRIVER, reviewed_at: '2026-11-21T09:00:00Z' } }],
      ],
      { session: OCR_MODULES },
    )
    renderApp('/reports?tab=docs')
    expect(await screen.findByText('ORD-1-1')).toBeInTheDocument()
    expect(screen.getByText('Ждут проверки: 1')).toBeInTheDocument()
    await userEvent.click(await screen.findByTestId('ocr-trip'))
    await userEvent.click(await screen.findByRole('button', { name: /^Чек АЗС/ }))
    expect(await screen.findByText('Отправил водитель Иванов Иван, рейс ORD-1-1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Отметить проверенным' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/ocr/documents/31/review/')?.body).toEqual({ reviewed: true }) })
  })

  it('карточки по рейсам: водитель и машина первыми, затем рейс и маршрут; фильтр по водителю и «Архив»', async () => {
    const GROUPS = { results: [{ id: 1, name: 'Иванов Иван', total: 2, pending: 1 }, { id: 0, name: '', total: 1, pending: 0 }] }
    const doc = { ...DOC, id: 41, source: 'driver_app', driver: 1, driver_name: 'Иванов Иван', route: 'Алматы → Астана', trip: 7, trip_number: 'ORD-7-1', vehicle_plate: '886AIA14' }
    const m = loggedIn([TYPES_ROUTE, ['GET', /^\/api\/ocr\/documents\/groups\//, { body: GROUPS }], byTrip([doc])], { session: OCR_MODULES })
    renderApp('/reports?tab=docs')
    const card = await screen.findByTestId('ocr-trip')
    expect(within(card).getByText('Иванов Иван · 886AIA14')).toBeInTheDocument()
    expect(within(card).getByText('ORD-7-1 · Алматы → Астана')).toBeInTheDocument()
    await userEvent.selectOptions(await screen.findByLabelText('Водитель'), '1')
    await waitFor(() => { expect(m.calls.some((c) => c.path.startsWith('/api/ocr/documents/by-trip/?') && c.path.includes('driver=1'))).toBe(true) })
    await userEvent.click(screen.getByRole('tab', { name: /Архив/ }))
    await waitFor(() => { expect(m.calls.some((c) => c.path.startsWith('/api/ocr/documents/by-trip/?') && c.path.includes('archived=true'))).toBe(true) })
    expect(await screen.findByText(/фото удаляются через 180 дней/)).toBeInTheDocument()
  })

  it('«Сверить с фото»: сомнительное сверху, подтверждение и правка сохраняются', async () => {
    const SHEET_DOC = {
      ...DOC, id: 9, doc_type: 'report_sheet', doc_type_name: 'Рукописный отчётный лист', engine: 'gemini', original_name: 'sheet.jpg', fields: {}, text: '',
      sheet: {
        page_type: 'main', models: ['gemini-3.5-flash-lite'], notes: [],
        raw: { header: { driver: 'Иванов' }, cash_received: [{ amount: '2000+200' }], fuel_tractor: [{ liters: '120', amount: '40000' }] },
        flags: { 'fuel_tractor[0].liters': ['Литры x цена = 37200, а сумма 40000'] }, alt: {},
      },
    }
    const m = loggedIn(
      [
        TYPES_ROUTE,
        ['GET', '/api/ocr/documents/9/image/', { body: 'x' }],
        byTrip([SHEET_DOC]),
        ['POST', '/api/ocr/documents/9/save-review/', { body: SHEET_DOC }],
      ],
      { session: OCR_MODULES },
    )
    renderApp('/reports?tab=docs')
    await userEvent.click(await screen.findByTestId('ocr-trip'))
    await userEvent.click(await screen.findByRole('button', { name: /^Рукописный отчётный лист/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Сверить с фото' }))
    const dialog = await screen.findByRole('dialog', { name: /Сверка с фото/ })
    const review = within(dialog)
    const done = review.getByRole('button', { name: 'Готово, проверено' })
    expect(done).toBeDisabled() // пока сомнительное не подтверждено
    expect(review.getByText('2000 + 200 = 2200')).toBeInTheDocument()
    expect(review.getByText('Осталось проверить: 1 из 1')).toBeInTheDocument()
    await userEvent.click(review.getByRole('button', { name: 'Верно' }))
    await waitFor(() => { expect(done).toBeEnabled() })
    const cash = review.getAllByLabelText('№1 · Сумма')[0] as HTMLElement
    await userEvent.clear(cash)
    await userEvent.type(cash, '2500')
    await userEvent.click(done)
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/ocr/documents/9/save-review/')?.body).toEqual({ edits: { 'cash_received[0].amount': '2500' }, checked: ['fuel_tractor[0].liters'], done: true }) })
  })

  it('перенос в расходы: строки листа, правка категории и суммы, подтверждение', async () => {
    const SHEET_DOC = {
      ...DOC, id: 9, doc_type: 'report_sheet', doc_type_name: 'Рукописный отчётный лист', engine: 'gemini', original_name: 'sheet.jpg', fields: {}, text: '', trip: 4, trip_number: 'ORD-1-1',
      sheet: { page_type: 'main', models: ['g'], notes: [], raw: { fuel_tractor: [{ liters: '120', amount: '37355' }] }, flags: {}, alt: {} },
    }
    const m = loggedIn(
      [
        TYPES_ROUTE,
        ['GET', '/api/ocr/documents/9/image/', { body: 'x' }],
        ['POST', '/api/ocr/documents/9/save-review/', { body: SHEET_DOC }],
        ['GET', '/api/ocr/documents/9/expense-lines/', { body: { trip: { id: 4, number: 'ORD-1-1' }, categories: [{ code: 'FUEL', name: 'Топливо' }, { code: 'ROAD', name: 'Дороги и сборы' }], lines: [{ key: 'fuel_tractor[0]', title: 'Заправка тягача, 120 л', category: 'FUEL', amount: '37355.00', currency: 'KZT', date: '2026-11-20' }, { key: 'main_expenses[0]', title: 'Платные дороги', category: 'ROAD', amount: '2200.00', currency: 'KZT', date: '2026-11-21' }] } }],
        ['POST', '/api/ocr/documents/9/to-expenses/', { body: { created: [1], transferred: ['fuel_tractor[0]'] } }],
        byTrip([SHEET_DOC]),
      ],
      { session: { modules: ['documents', 'ocr', 'drivers', 'finance'], permissions: [...ALL_OCR_AND_FINANCE, 'drivers.view'] } },
    )
    renderApp('/reports?tab=docs')
    await userEvent.click(await screen.findByTestId('ocr-trip'))
    await userEvent.click(await screen.findByRole('button', { name: /^Рукописный отчётный лист/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Сверить с фото' }))
    const review = await screen.findByRole('dialog', { name: /Сверка с фото/ })
    await userEvent.click(within(review).getByRole('button', { name: 'Перенести в расходы' }))
    const dialog = await screen.findByRole('dialog', { name: 'Перенос в расходы рейса' })
    expect(await within(dialog).findByText(/рейс ORD-1-1/)).toBeInTheDocument()
    const lines = await within(dialog).findAllByTestId('transfer-line')
    expect(lines).toHaveLength(2)
    await userEvent.click(within(lines[1] as HTMLElement).getByRole('checkbox')) // вторую строку не переносим
    const amount = within(lines[0] as HTMLElement).getByLabelText('Сумма')
    await userEvent.clear(amount)
    await userEvent.type(amount, '37000')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Перенести (1)' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/ocr/documents/9/to-expenses/')?.body).toEqual({ lines: [{ key: 'fuel_tractor[0]', title: 'Заправка тягача, 120 л', category: 'FUEL', amount: '37000', currency: 'KZT', date: '2026-11-20' }] }) })
  })
})

describe('Просмотр PDF', () => {
  it('PDF показывается встроенным окном со ссылками «Открыть» и «Скачать»', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf-1')
    render(<ImageViewer blob={new Blob(['%PDF-1.4'], { type: 'application/pdf' })} name="list.pdf" />)
    expect(screen.getByTestId('ocr-pdf')).toHaveAttribute('src', 'blob:pdf-1')
    expect(screen.getByRole('link', { name: 'Открыть PDF' })).toHaveAttribute('href', 'blob:pdf-1')
    expect(screen.getByRole('link', { name: 'Скачать' })).toHaveAttribute('download', 'list.pdf')
    expect(screen.queryByTestId('ocr-photo')).not.toBeInTheDocument()
    create.mockRestore()
  })
})
