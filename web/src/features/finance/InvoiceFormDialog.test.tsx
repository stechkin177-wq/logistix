import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from '../../test/fixtures'
import { VAT_RATES, makeInvoice } from '../../test/finance'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { CURRENCIES, handbookBody, makeLine, makeOrder } from '../../test/orders'
import { makeTrip } from '../../test/trips'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

const hb = [
  ['GET', '/api/handbooks/?code=vat_rate', { body: handbookBody('vat_rate', VAT_RATES) }],
  ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
  ['GET', /^\/api\/finance\/invoices\/\?/, { body: page([]) }],
] as MockRoutes

const LINES = [
  makeLine(),
  makeLine({ id: 101, title: 'Погрузка', category: 'Услуги', income: '50000.00', is_base: false }),
  makeLine({ id: 102, title: 'Расход', income: '0.00', expense: '10.00', is_base: false }),
]
const orderRoutes = [
  ['GET', '/api/orders/5/', { body: makeOrder() }],
  ['GET', /^\/api\/order-lines\/\?order=5/, { body: page(LINES) }],
] as MockRoutes

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Счёт клиенту: окно', () => {
  it('предлагает строки дохода, считает итоги при выборе строки и ставки НДС', async () => {
    loggedIn([...orderRoutes, ...hb])
    const user = userEvent.setup()
    renderApp('/finance/invoices/new?order=5')
    expect(await screen.findByLabelText('Включить строку Начальная ставка')).toBeInTheDocument()
    expect(screen.queryByLabelText('Включить строку Расход')).not.toBeInTheDocument() // без дохода
    await user.click(screen.getByLabelText('Включить строку Начальная ставка'))
    await user.selectOptions(screen.getByLabelText(/^Ставка НДС/), '34')
    const totals = screen.getByRole('group', { name: 'Итоги' })
    expect(within(totals).getAllByText(/250\s000,00/)).not.toHaveLength(0)
    expect(within(totals).getByText(/40\s000,00/)).toBeInTheDocument()
    expect(within(totals).getByText(/290\s000,00/)).toBeInTheDocument()
  })

  it('сохраняет черновик: POST с заказом, клиентом, валютой, ставкой и позициями', async () => {
    const m = loggedIn([
      ...orderRoutes, ...hb,
      ['POST', '/api/finance/invoices/', { status: 201, body: makeInvoice({ id: 21, status: 'draft', display_status: 'draft', number: '' }) }],
      ['GET', '/api/finance/invoices/21/', { body: makeInvoice({ id: 21, status: 'draft', display_status: 'draft', number: '' }) }],
      ['GET', /^\/api\/finance\/invoices\/21\/payments\//, { body: page([]) }],
    ])
    const user = userEvent.setup()
    renderApp('/finance/invoices/new?order=5')
    await user.click(await screen.findByLabelText('Включить строку Погрузка'))
    await user.selectOptions(screen.getByLabelText(/^Ставка НДС/), '31')
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => {
      expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({
        direction: 'out', party: 7, order: 5, currency: 11, vat_rate: 31, composed_by: 1,
        items: [{ title: 'Погрузка', amount_net: '50000.00', line: 101 }],
      })
    })
    expect(await screen.findByRole('heading', { name: /Черновик №21/ })).toBeInTheDocument()
  })

  it('без выбранных строк и ставки НДС не отправляет запрос и показывает ошибки', async () => {
    const m = loggedIn([...orderRoutes, ...hb])
    const user = userEvent.setup()
    renderApp('/finance/invoices/new?order=5')
    await user.click(await screen.findByRole('button', { name: 'Сохранить черновик' }))
    expect(await screen.findByText('Выберите хотя бы одну строку')).toBeInTheDocument()
    expect(screen.getByText('Выберите ставку НДС')).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('неверная сумма позиции блокирует сохранение', async () => {
    const m = loggedIn([...orderRoutes, ...hb])
    const user = userEvent.setup()
    renderApp('/finance/invoices/new?order=5')
    await user.click(await screen.findByLabelText('Включить строку Погрузка'))
    await user.selectOptions(screen.getByLabelText(/^Ставка НДС/), '31')
    const amount = screen.getByLabelText('Сумма без НДС: Погрузка')
    await user.clear(amount)
    await user.type(amount, '12,5x')
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    expect(await screen.findByText('Введите число')).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('ручная строка без услуги: итоги и отправка', async () => {
    const m = loggedIn([...orderRoutes, ...hb, ['POST', '/api/finance/invoices/', { status: 201, body: makeInvoice({ id: 9 }) }]])
    const user = userEvent.setup()
    renderApp('/finance/invoices/new?order=5')
    await screen.findByLabelText('Включить строку Погрузка')
    await user.selectOptions(screen.getByLabelText(/^Ставка НДС/), '31')
    await user.click(screen.getByRole('button', { name: 'Добавить строку вручную' }))
    await user.type(screen.getByLabelText('Название строки 1'), 'Простой')
    await user.clear(screen.getByLabelText('Кол-во 1'))
    await user.type(screen.getByLabelText('Кол-во 1'), '2')
    await user.type(screen.getByLabelText('Цена без НДС 1'), '500')
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => {
      expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({
        items: [{ title: 'Простой', quantity: '2', unit_price: '500.0000', amount_net: '1000.00', vat_rate: null }],
      })
    })
  })

  it('ошибка сервера «строка уже в другом счёте» показывается пользователю', async () => {
    loggedIn([
      ...orderRoutes, ...hb,
      ['POST', '/api/finance/invoices/', { status: 400, body: { detail: 'x', code: 'item_already_invoiced' } }],
    ])
    const user = userEvent.setup()
    renderApp('/finance/invoices/new?order=5')
    await user.click(await screen.findByLabelText('Включить строку Погрузка'))
    await user.selectOptions(screen.getByLabelText(/^Ставка НДС/), '31')
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    expect(await screen.findByText('Строка заказа уже включена в другой счёт')).toBeInTheDocument()
  })

  it('кнопка сохранения отключена без finance.create', async () => {
    loggedIn([...orderRoutes, ...hb], { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'finance.create') } })
    renderApp('/finance/invoices/new?order=5')
    expect(await screen.findByRole('button', { name: 'Сохранить черновик' })).toBeDisabled()
  })
})

describe('Правка черновика', () => {
  it('предзаполняет позиции и отправляет PATCH', async () => {
    const draft = makeInvoice({ id: 4, status: 'draft', display_status: 'draft', number: '', items: [{ id: 1, title: 'Начальная ставка', amount_net: '1000.00', line: 100, manual: false, quantity: '1', unit: '', unit_price: null, vat_rate: null }] })
    const m = loggedIn([
      ['GET', '/api/finance/invoices/4/', { body: draft }],
      ['PATCH', '/api/finance/invoices/4/', { body: draft }],
      ...orderRoutes, ...hb,
    ])
    const user = userEvent.setup()
    renderApp('/finance/invoices/4/edit')
    const include = await screen.findByLabelText('Включить строку Начальная ставка')
    await waitFor(() => { expect(include).toBeChecked() })
    expect(screen.getByLabelText('Сумма без НДС: Начальная ставка')).toHaveValue('1000.00')
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => {
      expect(m.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        order: 5, vat_rate: 34, items: [{ title: 'Начальная ставка', amount_net: '1000.00', line: 100 }],
      })
    })
  })

  it('цена «с НДС»: введённая сумма показана как есть и уходит на сервер', async () => {
    const draft = makeInvoice({ id: 4, status: 'draft', display_status: 'draft', number: '', price_mode: 'gross', items: [
      { id: 1, title: 'Начальная ставка', amount_net: '86.22', amount_gross: '100.01', line: 100, manual: false, quantity: '1', unit: '', unit_price: null, vat_rate: null },
      { id: 2, title: 'Простой', amount_net: '258.65', amount_gross: '300.03', line: null, manual: true, quantity: '3', unit: 'час', unit_price: '86.2155', vat_rate: null },
    ] })
    const m = loggedIn([['GET', '/api/finance/invoices/4/', { body: draft }], ['PATCH', '/api/finance/invoices/4/', { body: draft }], ...orderRoutes, ...hb])
    renderApp('/finance/invoices/4/edit')
    await waitFor(() => { expect(screen.getByLabelText('Включить строку Начальная ставка')).toBeChecked() })
    expect(screen.getByLabelText('Сумма с НДС: Начальная ставка')).toHaveValue('100.01')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => {
      expect(m.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ items: [
        { amount_gross: '100.01', line: 100 }, { amount_net: '258.65', amount_gross: '300.03', unit_price: '86.2155' },
      ] })
    })
  })

  it('очищенные срок оплаты и комментарий уходят на сервер явно (null и пустая строка)', async () => {
    const draft = makeInvoice({ id: 4, status: 'draft', display_status: 'draft', number: '', due_date: '2026-12-01', comment: 'старый', items: [{ id: 1, title: 'Начальная ставка', amount_net: '1000.00', line: 100, manual: false, quantity: '1', unit: '', unit_price: null, vat_rate: null }] })
    const m = loggedIn([['GET', '/api/finance/invoices/4/', { body: draft }], ['PATCH', '/api/finance/invoices/4/', { body: draft }], ...orderRoutes, ...hb])
    const user = userEvent.setup()
    renderApp('/finance/invoices/4/edit')
    const comment = await screen.findByLabelText('Примечание')
    await waitFor(() => { expect(comment).toHaveValue('старый') })
    await user.clear(comment)
    await user.clear(screen.getByLabelText(/Срок оплаты/))
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => {
      expect(m.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ comment: '', due_date: null })
    })
  })

  it('выставленный счёт правится целиком: PATCH без номера, заказа и валюты, кнопки «Выставить» нет', async () => {
    const issued = makeInvoice({ items: [{ id: 1, title: 'Начальная ставка', amount_net: '1000.00', line: 100, manual: false, quantity: '1', unit: '', unit_price: null, vat_rate: null }] })
    const m = loggedIn([['GET', '/api/finance/invoices/1/', { body: issued }], ['PATCH', '/api/finance/invoices/1/', { body: issued }], ...orderRoutes, ...hb])
    const user = userEvent.setup()
    renderApp('/finance/invoices/1/edit')
    expect(await screen.findByText(/номер остаётся прежним/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Выставить' })).not.toBeInTheDocument()
    const title = await screen.findByLabelText('Название в счёте: Начальная ставка')
    await waitFor(() => { expect(title).toHaveValue('Начальная ставка') })
    await user.clear(title)
    await user.type(title, 'Фрахт (исправлено)')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => {
      const body = m.calls.find((c) => c.method === 'PATCH')?.body as Record<string, unknown>
      expect(body.items).toMatchObject([{ title: 'Фрахт (исправлено)', line: 100 }])
      expect(body).not.toHaveProperty('number')
      expect(body).not.toHaveProperty('order')
      expect(body).not.toHaveProperty('currency')
    })
  })

  it('отменённый счёт править нельзя', async () => {
    loggedIn([['GET', '/api/finance/invoices/1/', { body: makeInvoice({ status: 'cancelled', display_status: 'cancelled' }) }], ...orderRoutes, ...hb])
    renderApp('/finance/invoices/1/edit')
    expect(await screen.findByText(/Отменённый счёт изменить нельзя/)).toBeInTheDocument()
  })
})

describe('Счёт перевозчика: форма', () => {
  const tripRoutes = [
    ['GET', '/api/trips/90/', { body: makeTrip() }],
    ['GET', /^\/api\/order-lines\/\?order=5/, { body: page([makeLine(), makeLine({ id: 103, title: 'Перевозка', income: '0.00', expense: '80000.00', is_base: false })]) }],
  ] as MockRoutes

  it('по рейсу показывает строки расхода и отправляет счёт перевозчика', async () => {
    const m = loggedIn([
      ...tripRoutes, ...hb,
      ['POST', '/api/finance/invoices/', { status: 201, body: makeInvoice({ id: 30, direction: 'in', status: 'draft', display_status: 'draft', number: '' }) }],
      ['GET', '/api/finance/invoices/30/', { body: makeInvoice({ id: 30, direction: 'in', status: 'draft', display_status: 'draft', number: '' }) }],
      ['GET', /^\/api\/finance\/invoices\/30\/payments\//, { body: page([]) }],
    ])
    const user = userEvent.setup()
    renderApp('/finance/invoices/new?direction=in&trip=90')
    await user.click(await screen.findByLabelText('Включить строку Перевозка'))
    await user.selectOptions(screen.getByLabelText(/^Ставка НДС/), '31')
    await user.type(screen.getByLabelText('Номер у перевозчика'), 'К-77')
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }))
    await waitFor(() => {
      expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({
        direction: 'in', party: 6, trip: 90, currency: 11, vat_rate: 31, external_number: 'К-77', composed_by: 1,
        items: [{ title: 'Перевозка', amount_net: '80000.00', line: 103 }],
      })
    })
  })

  it('если у заказов рейса нет расхода, предлагает создать его из цены рейса', async () => {
    loggedIn([
      ['GET', '/api/trips/90/', { body: makeTrip() }],
      ['GET', /^\/api\/order-lines\/\?order=5/, { body: page([makeLine()]) }],
      ...hb,
    ])
    renderApp('/finance/invoices/new?direction=in&trip=90')
    expect(await screen.findByText(/создайте расход из цены рейса/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Создать расход из цены рейса' })).toBeEnabled()
  })
})

describe('Окно счёта: закрытие и ссылки', () => {
  it('пустое окно закрывается без вопросов, правка поля требует подтверждения', async () => {
    loggedIn([...orderRoutes, ...hb])
    const user = userEvent.setup()
    renderApp('/finance?tab=invoices&invoiceForm=new&invoiceOrder=5')
    const dialog = await screen.findByRole('dialog', { name: 'Новый счёт клиенту' })
    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }))
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: 'Новый счёт клиенту' })).not.toBeInTheDocument() })

    await user.click(await screen.findByRole('button', { name: 'Выставить счёт' }))
    const second = await screen.findByRole('dialog', { name: 'Новый счёт клиенту' })
    await user.click(await within(second).findByRole('button', { name: 'Добавить строку вручную' }))
    await user.click(within(second).getByRole('button', { name: 'Отмена' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Закрыть без сохранения?' })
    await user.click(within(confirm).getByRole('button', { name: 'Отмена' }))
    expect(screen.getByRole('dialog', { name: 'Новый счёт клиенту' })).toBeInTheDocument() // осталось в окне
    await user.click(within(second).getByRole('button', { name: 'Отмена' }))
    await user.click(await screen.findByRole('button', { name: 'Закрыть без сохранения' }))
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: 'Новый счёт клиенту' })).not.toBeInTheDocument() })
  })

  it('кнопка «Править» в карточке черновика открывает окно поверх карточки', async () => {
    const draft = makeInvoice({ id: 4, status: 'draft', display_status: 'draft', number: '', items: [{ id: 1, title: 'Начальная ставка', amount_net: '1000.00', line: 100, manual: false, quantity: '1', unit: '', unit_price: null, vat_rate: null }] })
    loggedIn([
      ['GET', '/api/finance/invoices/4/', { body: draft }],
      ['GET', /^\/api\/finance\/invoices\/4\/payments\//, { body: page([]) }],
      ...orderRoutes, ...hb,
    ])
    const user = userEvent.setup()
    renderApp('/finance/invoices/4')
    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    const dialog = await screen.findByRole('dialog', { name: /Правка черновика/ })
    expect(await within(dialog).findByLabelText('Включить строку Начальная ставка')).toBeInTheDocument()
  })
})
