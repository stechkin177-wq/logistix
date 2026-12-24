import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const REPORT = {
  id: 7, status: 'submitted', trip_id: 3, trip_number: 'TR-3', driver_name: 'Иван', vehicle_plate: '123ABC', submitted_at: '2026-12-02T10:00:00Z', reviewed_at: null, review_note: '',
  totals: { by_currency: { KZT: 5000 }, liters: 0 },
  values: { cargo_intact: true }, schema: [{ code: 'cargo_intact', label: 'Груз цел', kind: 'yesno', required: true, options: [] }],
  lines: [{ id: 1, kind: 'expense', category: 'ROAD', category_name: 'Дороги и сборы', amount: '5000', currency: 'KZT', liters: null, spent_on: '2026-12-01', note: '', transferred: false }],
}
const OFFICE = { modules: ['drivers', 'finance'], permissions: ['ocr.view', 'ocr.update', 'finance.create'] }

describe('Отчётность', () => {
  it('офис открывает отчёт и возвращает его с причиной', async () => {
    let body: unknown
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [REPORT], counts: { submitted: 1 } } }],
      ['GET', '/api/trip-reports/7/', { body: REPORT }],
      ['POST', '/api/trip-reports/7/review/', (call: { body?: unknown }) => { body = call.body; return { body: { ...REPORT, status: 'rejected' } } }],
    ] as never, { session: OFFICE })
    renderApp('/reports')
    const row = await screen.findByTestId('report-row')
    expect(within(row).getByText(/TR-3/)).toBeInTheDocument()
    await userEvent.click(row)
    expect(await screen.findByText('Дороги и сборы', { exact: false })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Вернуть водителю' }))
    expect(screen.getByRole('button', { name: 'Вернуть' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/Причина возврата/), 'Нет чека')
    await userEvent.click(screen.getByRole('button', { name: 'Вернуть' }))
    await waitFor(() => { expect(body).toEqual({ decision: 'reject', note: 'Нет чека' }) })
  })

  it('водитель заполняет отчёт: обязательное поле блокирует отправку, строка уходит в запросе', async () => {
    let body: { values?: unknown; lines?: unknown[] } | undefined
    const data = {
      fields: [{ code: 'cargo_intact', label: 'Груз цел', kind: 'yesno', required: true, options: [] }],
      categories: [{ code: 'ROAD', name: 'Дороги и сборы' }, { code: 'FUEL', name: 'Топливо' }],
      currencies: [{ code: 'KZT', name: 'Тенге' }],
      report: { ...REPORT, status: 'draft', values: {}, lines: [], schema: [] },
    }
    loggedIn([
      ['GET', '/api/driver/trips/3/report/', { body: data }],
      ['POST', '/api/driver/trips/3/report/submit/', (call: { body?: unknown }) => { body = call.body as typeof body; return { body: { ...REPORT, status: 'submitted' } } }],
    ] as never, { session: { modules: ['logistics', 'drivers', 'driver_app'], permissions: ['driver.use'] } })
    renderApp('/driver/trips/3/report')
    const send = await screen.findByRole('button', { name: 'Отправить отчёт' })
    expect(send).toBeDisabled()
    await userEvent.selectOptions(screen.getByLabelText(/Груз цел/), 'yes')
    await userEvent.click(screen.getByRole('button', { name: 'Добавить заправку' }))
    const line = screen.getByTestId('report-line')
    await userEvent.type(within(line).getByLabelText('Литры'), '40')
    await userEvent.type(within(line).getByLabelText('Сумма'), '20000')
    await userEvent.selectOptions(within(line).getByLabelText('Валюта'), 'KZT')
    await userEvent.click(screen.getByRole('button', { name: 'Отправить отчёт' }))
    await waitFor(() => { expect(body?.values).toEqual({ cargo_intact: true }) })
    expect(body?.lines?.[0]).toMatchObject({ kind: 'fuel', liters: '40', amount: '20000', currency: 'KZT' })
  })

  it('водитель: фото листа даёт строки, сомнительное сверху, «Верно» уходит в черновике', async () => {
    let put: { lines?: { id?: number; confirmed?: boolean }[] } | undefined
    const sheetLine = { id: 11, kind: 'fuel', category: 'FUEL', category_name: 'Топливо', amount: '37355', currency: 'KZT', liters: '120', spent_on: '2026-11-18', note: 'Заправка тягача, 120 л', transferred: false, source: 'sheet', read_value: { amount: '37355.00' }, flags: ['цифра нечёткая'], driver_edited: false, driver_confirmed: false }
    const base = {
      fields: [], categories: [{ code: 'ROAD', name: 'Дороги и сборы' }, { code: 'FUEL', name: 'Топливо' }], currencies: [{ code: 'KZT', name: 'Тенге' }],
      report: { ...REPORT, status: 'draft', values: {}, lines: [], schema: [], documents: [], sheet_header: {}, checks: [], updated_at: '1' },
    }
    const after = { ...base.report, updated_at: '2', lines: [sheetLine], sheet_header: { end_odometer_km: 512300 }, documents: [{ id: 5, doc_type: 'report_sheet', doc_type_name: 'Отчётный лист', status: 'done', error: '', created_at: '2026-11-20T10:00:00Z', has_file: true, flags_count: 1 }] }
    let uploaded = false
    const m = loggedIn([
      ['GET', '/api/driver/report-types/', { body: { results: [{ code: 'report_sheet', name: 'Отчётный лист', handler: 'sheet' }] } }],
      ['GET', '/api/driver/trips/3/report/', () => ({ body: uploaded ? { ...base, report: after } : base })],
      ['POST', '/api/driver/trips/3/report/documents/', () => { uploaded = true; return { status: 201, body: after } }],
      ['PUT', '/api/driver/trips/3/report/', (call: { body?: unknown }) => { put = call.body as typeof put; return { body: after } }],
    ] as never, { session: { modules: ['logistics', 'drivers', 'driver_app', 'ocr'], permissions: ['driver.use'] } })
    renderApp('/driver/trips/3/report?done=1')
    expect(await screen.findByText(/Рейс завершён/)).toBeInTheDocument()
    await userEvent.upload(await screen.findByTestId('report-file-1'), new File(['x'], 'sheet.jpg', { type: 'image/jpeg' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/driver/trips/3/report/documents/')).toBe(true) })
    const doubts = await screen.findByTestId('report-doubts')
    expect(doubts).toHaveTextContent('цифра нечёткая')
    expect(screen.getByTestId('sheet-header')).toHaveTextContent('512300')
    expect(screen.getByTestId('report-doc')).toHaveTextContent('Сомнительных значений: 1')
    await userEvent.click(within(doubts).getByRole('button', { name: 'Верно, как на листе' }))
    expect(screen.queryByTestId('report-doubts')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => { expect(put?.lines?.[0]).toMatchObject({ id: 11, confirmed: true }) })
  })

  it('водитель: набранное не теряется, когда приходят строки листа; ручная строка-повтор подсвечена; черновик несёт known_docs', async () => {
    let put: { known_docs?: number[]; values?: Record<string, unknown> } | undefined
    const sheetLine = { id: 11, kind: 'expense', category: 'ROAD', category_name: 'Дороги', amount: '2500', currency: 'KZT', liters: null, spent_on: '2026-11-19', note: 'Платная дорога', transferred: false, source: 'sheet', read_value: { amount: '2500.00' }, flags: [], driver_edited: false, driver_confirmed: false }
    const field = { code: 'remarks', label: 'Замечания', kind: 'text', required: false, options: [] }
    const base = {
      fields: [field], categories: [{ code: 'ROAD', name: 'Дороги' }, { code: 'FUEL', name: 'Топливо' }], currencies: [{ code: 'KZT', name: 'Тенге' }],
      report: { ...REPORT, status: 'draft', values: {}, lines: [], schema: [], documents: [], sheet_header: {}, checks: [], updated_at: '1' },
    }
    const after = { ...base.report, updated_at: '2', lines: [sheetLine], documents: [{ id: 5, doc_type: 'report_sheet', doc_type_name: 'Отчётный лист', status: 'done', error: '', created_at: '2026-11-20T10:00:00Z', has_file: true, flags_count: 0 }] }
    let uploaded = false
    loggedIn([
      ['GET', '/api/driver/report-types/', { body: { results: [{ code: 'report_sheet', name: 'Отчётный лист', handler: 'sheet' }] } }],
      // сервер помнит сохранённые значения
      ['GET', '/api/driver/trips/3/report/', () => ({ body: { ...base, report: { ...(uploaded ? after : base.report), values: put?.values ?? {} } } })],
      ['POST', '/api/driver/trips/3/report/documents/', () => { uploaded = true; return { status: 201, body: after } }],
      ['PUT', '/api/driver/trips/3/report/', (call: { body?: unknown }) => { put = call.body as typeof put; return { body: base.report } }],
    ] as never, { session: { modules: ['logistics', 'drivers', 'driver_app', 'ocr'], permissions: ['driver.use'] } })
    renderApp('/driver/trips/3/report')
    await userEvent.type(await screen.findByLabelText('Замечания'), 'всё ок')
    await userEvent.upload(screen.getByTestId('report-file-1'), new File(['x'], 'sheet.jpg', { type: 'image/jpeg' }))
    // перед фото набранное сохранено; после фото оно на месте, строка листа добавилась
    await waitFor(() => { expect(put?.values).toEqual({ remarks: 'всё ок' }) })
    // строка листа без сомнений - одной строкой; нажатие открывает форму
    const row = await screen.findByRole('button', { name: 'Изменить: Платная дорога' })
    expect(row.closest('[data-compact]')).toHaveTextContent('2500 KZT')
    expect(screen.getByLabelText('Замечания')).toHaveValue('всё ок')
    await userEvent.click(row)
    expect(await screen.findByDisplayValue('Платная дорога')).toBeInTheDocument()
    // ручная строка с той же датой и суммой - предупреждение о двойном расходе
    await userEvent.click(screen.getByText('Добавить строку вручную'))
    await userEvent.click(screen.getByRole('button', { name: 'Добавить расход' }))
    const manual = screen.getAllByTestId('report-line').at(-1) as HTMLElement
    await userEvent.type(within(manual).getByLabelText('Сумма'), '2500')
    await userEvent.clear(within(manual).getByLabelText('Дата'))
    await userEvent.type(within(manual).getByLabelText('Дата'), '19.11.2026')
    expect(await within(manual).findByTestId('line-duplicate')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => { expect(put?.known_docs).toEqual([5]) })
  })

  it('офис: фото слева, замечания сверки сверху, «Принять и перенести в расходы» одним шагом', async () => {
    let body: unknown
    const full = {
      ...REPORT, warnings: 1, notes: 1,
      documents: [{ id: 5, doc_type: 'report_sheet', doc_type_name: 'Отчётный лист', status: 'done', error: '', created_at: '2026-11-20T10:00:00Z', has_file: true, flags_count: 1 }],
      checks: [{ code: 'odometer', level: 'warning', resolved: true, message: 'Одометр: на листе 512300, при завершении рейса 512400' }, { code: 'confirmed', level: 'info', message: 'Водитель сверил с листом' }],
      sheet_header: { end_odometer_km: 512300 },
    }
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [full], counts: { submitted: 1 } } }],
      ['GET', '/api/trip-reports/7/', { body: full }],
      ['GET', '/api/ocr/documents/5/image/', { body: 'x', headers: { 'content-type': 'image/jpeg' } }],
      ['POST', '/api/trip-reports/7/review/', (call: { body?: unknown }) => { body = call.body; return { body: { ...full, status: 'accepted', created: [1] } } }],
    ] as never, { session: { ...OFFICE, modules: [...OFFICE.modules, 'finance'], permissions: [...OFFICE.permissions, 'finance.create'] } })
    renderApp('/reports')
    const row = await screen.findByTestId('report-row')
    expect(within(row).getByText('Замечаний: 1')).toBeInTheDocument()
    await userEvent.click(row)
    expect(await screen.findByTestId('report-photos')).toBeInTheDocument()
    expect(screen.getByTestId('report-checks')).toHaveTextContent('Одометр: на листе 512300')
    await userEvent.click(screen.getByRole('button', { name: 'Принять и перенести в расходы' }))
    await waitFor(() => { expect(body).toEqual({ decision: 'accept', transfer: true }) })
  })

  it('строка списка: метки документов, глаз открывает просмотр, «Исправлен водителем» после возврата', async () => {
    const docs = [
      { id: 1, doc_type: 'report_sheet', doc_type_name: 'Лист', status: 'done', error: '', created_at: '2026-12-02T10:00:00Z', has_file: true, flags_count: 0 },
      { id: 2, doc_type: 'fuel_receipt', doc_type_name: 'Чек', status: 'done', error: '', created_at: '2026-12-02T10:00:00Z', has_file: true, flags_count: 0 },
      { id: 3, doc_type: 'fuel_receipt', doc_type_name: 'Чек', status: 'done', error: '', created_at: '2026-12-02T10:00:00Z', has_file: true, flags_count: 0 },
    ]
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [{ ...REPORT, returns_count: 1, documents: docs }], counts: { submitted: 1 } } }],
      ['GET', /^\/api\/ocr\/documents\/\d+\/image\//, { status: 404, body: { detail: 'x' } }],
    ] as never, { session: OFFICE })
    renderApp('/reports')
    const row = await screen.findByTestId('report-row')
    expect(within(row).getByText('Лист')).toBeInTheDocument()
    expect(within(row).getByText('Чек ×2')).toBeInTheDocument()
    expect(within(row).getByText('На проверке')).toBeInTheDocument()
    expect(within(row).getByText('Исправлен водителем')).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Посмотреть документы' }))
    expect(await screen.findByRole('dialog', { name: /Документы отчёта TR-3/ })).toBeInTheDocument()
  })

  it('аванс выдаётся из «+» (адрес ?advance=1) и уходит записью', async () => {
    let advance: unknown
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [], counts: {} } }],
      ['GET', '/api/driver-rates/', { body: { results: [{ driver_id: 1, driver_name: 'Иван', per_km: '50', per_day: '3000', per_trip: '0', currency: 'KZT' }], currencies: [{ code: 'KZT', name: 'Тенге' }] } }],
      ['POST', '/api/driver-advances/', (call: { body?: unknown }) => { advance = call.body; return { status: 201, body: {} } }],
    ] as never, { session: { modules: ['drivers', 'finance'], permissions: ['finance.view', 'finance.create', 'drivers.view'] } })
    renderApp('/reports?advance=1')
    expect(screen.queryByRole('button', { name: 'Аванс водителю' })).not.toBeInTheDocument()
    await userEvent.type(await screen.findByLabelText(/Сумма/), '15000')
    await userEvent.click(screen.getByRole('button', { name: 'Записать аванс' }))
    await waitFor(() => { expect(advance).toMatchObject({ driver: 1, amount: '15000', currency: 'KZT' }) })
  })

  it('правила сдачи: срок сохраняется', async () => {
    let saved: unknown
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [], counts: {} } }],
      ['GET', /^\/api\/report-form\//, { body: { fields: [], currencies: [], categories: [] } }],
      ['GET', '/api/driver-rating/settings/', { body: { report_due_days: 3, auto_accept: false, remind_driver: true, notify_office_overdue: true, block_departure: false } }],
      ['PUT', '/api/driver-rating/settings/', (call: { body?: unknown }) => { saved = call.body; return { body: {} } }],
    ] as never, { session: { modules: ['drivers'], permissions: ['ocr.view', 'ocr.update', 'drivers.view', 'drivers.update'] } })
    renderApp('/reports?tab=form')
    const input = await screen.findByLabelText('Срок сдачи отчёта, дней')
    await userEvent.clear(input)
    await userEvent.type(input, '5')
    await userEvent.tab()
    await waitFor(() => { expect(saved).toEqual({ report_due_days: 5 }) })
  })
  it('замечания: ответ готовой кнопкой и своё значение, принять закрыто, пока не всё разобрано', async () => {
    const bodies: unknown[] = []
    const check = { code: 'odometer', level: 'warning', key: 'odometer', title: 'Одометр не совпал', message: 'на листе 512300, в рейсе 512400', options: [{ label: '512400 · как в рейсе', resolve: true, set: { target: 'header', key: 'end_odometer_km', value: '512400' } }], edit: { target: 'header', key: 'end_odometer_km' } }
    const full = { ...REPORT, checks: [check, { code: 'duplicate', level: 'warning', key: 'duplicate:1', title: 'Повтор', message: 'Платон', resolved: false }] }
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [full], counts: { submitted: 1 } } }],
      ['GET', '/api/trip-reports/7/', { body: full }],
      ['POST', '/api/trip-reports/7/fix/', (call: { body?: unknown }) => { bodies.push(call.body); return { body: full } }],
    ] as never, { session: OFFICE })
    renderApp('/reports')
    await userEvent.click(await screen.findByTestId('report-row'))
    expect(await screen.findByText('Разобрано 0 из 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Принять и перенести в расходы' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '512400 · как в рейсе' }))
    await waitFor(() => { expect(bodies[0]).toEqual({ set: { target: 'header', key: 'end_odometer_km', value: '512400' }, resolve: 'odometer' }) })
    await userEvent.type(screen.getByLabelText('Своё значение'), '512 350')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить значение' }))
    await waitFor(() => { expect(bodies[1]).toEqual({ set: { target: 'header', key: 'end_odometer_km', value: '512 350' }, resolve: 'odometer' }) })
  })

  it('остаток денег: подсказка системы, своя причина и отмена решения', async () => {
    const bodies: unknown[] = []
    const cash = { currency: 'RUB', diff: '32000.00', received: '60000', remaining: '28000', entries: [], hints: [{ text: 'Похоже, водитель менял деньги.', label: 'Да, обмен', body: { cash: { kind: 'exchange', currency: 'RUB', amount: '32000', other_currency: 'KZT', other_amount: '179200' } } }] }
    const done = { ...cash, currency: 'CNY', diff: '0.00', hints: [], entries: [{ id: 5, kind: 'shortage', text: 'Недостача водителя: 100 CNY', auto: false, amount: '100.00', currency: 'CNY' }] }
    const full = { ...REPORT, checks: [
      { code: 'cash_remaining', level: 'warning', key: 'cash:RUB', title: 'Куда ушли 32 000 RUB?', message: 'Получено 60 000', resolved: false, cash },
      { code: 'cash_remaining', level: 'warning', key: 'cash:CNY', title: 'Остаток CNY сошёлся', message: 'Недостача', resolved: true, cash: done },
    ] }
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [full], counts: { submitted: 1 } } }],
      ['GET', '/api/trip-reports/7/', { body: full }],
      ['POST', '/api/trip-reports/7/fix/', (call: { body?: unknown }) => { bodies.push(call.body); return { body: full } }],
    ] as never, { session: OFFICE })
    renderApp('/reports')
    await userEvent.click(await screen.findByTestId('report-row'))
    await userEvent.click(await screen.findByRole('button', { name: 'Да, обмен' }))
    await waitFor(() => { expect(bodies[0]).toEqual(cash.hints[0]?.body) })
    expect(screen.queryByRole('button', { name: 'Оставить как есть' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Другая причина' }))
    const sum = screen.getByLabelText('Сумма, RUB')
    await userEvent.clear(sum)
    await userEvent.type(sum, '12000')
    await userEvent.click(screen.getByRole('button', { name: 'Недостача водителя' }))
    await waitFor(() => { expect(bodies[1]).toEqual({ cash: { kind: 'shortage', currency: 'RUB', amount: '12000' } }) })
    await userEvent.click(screen.getByText('Остаток CNY сошёлся'))
    await userEvent.click(screen.getByRole('button', { name: 'Отменить' }))
    await waitFor(() => { expect(bodies[2]).toEqual({ undo_cash: 5 }) })
  })

  it('пустой остаток: офис отвечает готовой кнопкой', async () => {
    const bodies: unknown[] = []
    const cash = { currency: 'RUB', diff: '28000.00', received: '60000', remaining: null, entries: [], hints: [] }
    const full = { ...REPORT, checks: [{ code: 'cash_empty', level: 'warning', key: 'cash:RUB', title: 'Какой остаток RUB?', message: 'Остаток не указан', resolved: false, cash }] }
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [full], counts: { submitted: 1 } } }],
      ['GET', '/api/trip-reports/7/', { body: full }],
      ['POST', '/api/trip-reports/7/fix/', (call: { body?: unknown }) => { bodies.push(call.body); return { body: full } }],
    ] as never, { session: OFFICE })
    renderApp('/reports')
    await userEvent.click(await screen.findByTestId('report-row'))
    expect(await screen.findByRole('button', { name: /Осталось 28.000 RUB/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Недостача водителя' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Всё потрачено, остаток 0' }))
    await waitFor(() => { expect(bodies[0]).toEqual({ set: { target: 'cash', key: 'cash_remaining', currency: 'RUB', value: '0' } }) })
  })

  it('пустое «получено»: как по расчёту, переводом или оплата картой', async () => {
    const bodies: unknown[] = []
    const cash = { currency: 'RUB', diff: '-60000.00', received: null, remaining: '28000', transfer: '65000', entries: [], hints: [] }
    const card = { ...cash, currency: 'KZT', diff: '-500.00', remaining: '0', transfer: null }
    const full = { ...REPORT, checks: [
      { code: 'cash_unreceived', level: 'warning', key: 'cash_in:RUB', title: 'Сколько RUB получил водитель?', message: '', resolved: false, cash },
      { code: 'cash_unreceived', level: 'warning', key: 'cash_in:KZT', title: 'Сколько KZT получил водитель?', message: '', resolved: false, cash: card },
    ] }
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [full], counts: { submitted: 1 } } }],
      ['GET', '/api/trip-reports/7/', { body: full }],
      ['POST', '/api/trip-reports/7/fix/', (call: { body?: unknown }) => { bodies.push(call.body); return { body: full } }],
    ] as never, { session: OFFICE })
    renderApp('/reports')
    await userEvent.click(await screen.findByTestId('report-row'))
    expect(await screen.findByRole('button', { name: /Получил 65.000 RUB переводом/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /платили картой/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Получил 60.000 RUB, как по расчёту/ }))
    await waitFor(() => { expect(bodies[0]).toEqual({ set: { target: 'cash', key: 'cash_received', currency: 'RUB', value: '60000' } }) })
    await userEvent.click(await screen.findByRole('button', { name: /Сколько KZT/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Наличных не было, платили картой' }))
    await waitFor(() => { expect(bodies[1]).toEqual({ resolve: 'cash_in:KZT' }) })
  })

  it('зарплата: итог, помеченный аванс и сохранение ставки', async () => {
    const rate = { driver_id: 4, driver_name: 'Иван Петров', per_km: '0', per_day: '0', per_trip: '300000.00', currency: 'KZT' }
    const row = {
      driver_id: 4, driver_name: 'Иван Петров', trips: 1, km: 0, days: 1, currency: 'KZT', rate, accrued: 300000, to_pay: 244000,
      advances: { RUB: 10000 }, shortages: {}, own: {}, advances_total: 56000, shortages_total: 0, own_total: 0, carry_total: 0, left: 244000, payout: null, no_rate_for: {}, issues: 1,
      trip_rows: [{ trip_id: 3, trip_number: 'TR-3', completed_on: '2026-12-03', km: 0, days: 1, amount: 300000, issues: ['no_report'] }],
      held: [{ kind: 'advance', id: 9, date: '2026-12-02', amount: 10000, currency: 'RUB', note: 'на карту', trip_number: 'TR-3', converted: 56000, rate: '5.6' }],
    }
    const bodies: unknown[] = []
    const payouts: unknown[] = []
    loggedIn([
      ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [], counts: {} } }],
      ['GET', /^\/api\/payroll\//, { body: { results: [row] } }],
      ['GET', '/api/driver-rates/', { body: { results: [rate], currencies: [{ code: 'KZT', name: 'Тенге' }] } }],
      ['POST', '/api/driver-payouts/', (call: { body?: unknown }) => { payouts.push(call.body); return { status: 201, body: { id: 1 } } }],
      ['PUT', '/api/driver-rates/', (call: { body?: unknown }) => { bodies.push(call.body); return { body: rate } }],
    ] as never, { session: { ...OFFICE, permissions: [...OFFICE.permissions, 'finance.view', 'finance.update', 'finance.create'] } })
    renderApp('/reports?tab=payroll')
    await userEvent.click(await screen.findByRole('button', { name: 'Иван Петров' }))
    const dialog = await screen.findByTestId('payroll-dialog')
    expect(dialog).toHaveTextContent('Аванс')
    expect(dialog).toHaveTextContent(/244.000/)
    expect(dialog).toHaveTextContent('отчёт не принят')
    // частичная выплата: видно, что перейдёт дальше, и сервер получает сумму с экрана для сверки
    const amount = screen.getByLabelText('Сумма, KZT')
    await userEvent.clear(amount)
    await userEvent.type(amount, '200000')
    expect(dialog).toHaveTextContent(/перейдёт недоплата: 44.000/)
    await userEvent.click(screen.getByRole('button', { name: 'Отметить выплаченным' }))
    await waitFor(() => { expect(payouts[0]).toMatchObject({ driver: 4, amount: '200000', expected: '244000' }) })
    await userEvent.click(screen.getByRole('button', { name: 'Изменить ставку' }))
    await userEvent.type(screen.getByLabelText('За километр'), '12,5')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить ставку' }))
    await waitFor(() => { expect(bodies[0]).toEqual({ driver: 4, currency: 'KZT', per_km: '12.5', per_day: '0', per_trip: '300000' }) })
  })
})
