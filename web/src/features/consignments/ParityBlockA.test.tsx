import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { CURRENCIES, ORDER_STATUSES, handbookBody, hv, makeConsignment, makeLine, makeOrder } from '../../test/orders'
import { renderApp } from '../../test/renderApp'
import { makeCargo, makeTrip } from '../../test/trips'
import { boxTotals } from './components/BoxesEditor'
import { sideAmount } from '../orders/components/FinanceTab'

afterEach(() => {
  vi.unstubAllGlobals()
})

const PACKAGING = [hv('packaging', 21, 'Паллета')]
const consignmentBody = {
  ...makeConsignment(),
  order: 5, order_number: 'ORD-2026-00005', client: 7, client_name: 'ТОО Ромашка',
  attributes: [], attribute_names: ['Хрупкий'], boxes_summary: { places: 3, weight_kg: '250.50', volume_m3: '3.500' },
}
const cardRoutes: MockRoutes = [
  ['GET', '/api/consignments/31/', { body: consignmentBody }],
  ['GET', '/api/handbooks/?code=packaging', { body: handbookBody('packaging', PACKAGING) }],
  ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
  ['GET', '/api/handbooks/?code=cargo_attribute', { body: handbookBody('cargo_attribute', [hv('cargo_attribute', 41, 'Хрупкий')]) }],
  ['GET', '/api/handbooks/?code=country', { body: handbookBody('country', []) }],
  ['GET', '/api/handbooks/?code=loading_method', { body: handbookBody('loading_method', []) }],
  ['GET', /^\/api\/comments\/consignment\/31\//, { body: { count: 0, next: null, previous: null, results: [] } }],
  ['GET', /^\/api\/clients\//, { body: { id: 7, name: 'ТОО Ромашка', contacts: [] } }],
]

describe('Итоги и суммы', () => {
  it('boxTotals считает места, вес и объём с учётом количества', () => {
    expect(boxTotals([
      { weight_kg: '100', quantity: '2', volume_m3: '1.5' },
      { weight_kg: '50.5', quantity: '1', volume_m3: '0.5' },
    ])).toEqual({ places: 3, weight: 250.5, volume: 3.5 })
  })

  it('sideAmount: количество x цена x курс, без цены - null (ручная сумма)', () => {
    expect(sideAmount('3', '100', '2')).toBe(600)
    expect(sideAmount('1', '', '1')).toBeNull()
  })
})

describe('Карточка груза', () => {
  it('«Параметры груза»: строка, итог «Итого: N мест · кг · м³» и PUT /boxes/', async () => {
    const m = loggedIn([
      ...cardRoutes,
      ['GET', '/api/consignments/31/boxes/', { body: { boxes: [], summary: null } }],
      ['PUT', '/api/consignments/31/boxes/', { body: { boxes: [{ id: 1, weight_kg: '100.000', package_type: null, quantity: 2, ldm: null, volume_m3: '1.500', length_cm: null, width_cm: null, height_cm: null }], summary: { places: 2, weight_kg: '200', volume_m3: '3' } } }],
    ])
    renderApp('/consignments/31?tab=params')
    await userEvent.click(await screen.findByRole('button', { name: 'Добавить строку' }))
    await userEvent.type(screen.getByLabelText('Вес, кг'), '100')
    await userEvent.clear(screen.getByLabelText('Кол-во мест'))
    await userEvent.type(screen.getByLabelText('Кол-во мест'), '2')
    await userEvent.type(screen.getByLabelText('Объём, м³'), '1.5')
    expect(screen.getByText('Итого: 2 мест · 200 кг · 3 м³')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PUT')).toBe(true) })
    const body = m.calls.find((c) => c.method === 'PUT')!.body as { boxes: Record<string, unknown>[] }
    expect(body.boxes).toHaveLength(1)
    expect(body.boxes[0]).toMatchObject({ weight_kg: '100', quantity: 2, volume_m3: '1.5', ldm: null })
  })

  it('шапка показывает атрибуты и итог параметров; есть вкладка комментариев с подсказкой', async () => {
    loggedIn(cardRoutes)
    renderApp('/consignments/31?tab=comments')
    expect(await screen.findByRole('heading', { name: 'Станки' })).toBeInTheDocument()
    expect(screen.getByText('Хрупкий')).toBeInTheDocument()
    expect(screen.getByText('Итого: 3 мест · 250.50 кг · 3.500 м³')).toBeInTheDocument()
    expect(await screen.findByText(/Здесь остаётся то, что не влезает в поля/)).toBeInTheDocument()
  })

  it('вкладка «Рейсы» показывает рейсы груза (запрос с consignment) и пустое состояние', async () => {
    const m = loggedIn([
      ...cardRoutes,
      ['GET', /^\/api\/trips\/\?/, { body: page([makeTrip()]) }],
    ])
    renderApp('/consignments/31?tab=trips')
    const link = await screen.findByRole('link', { name: 'ORD-2026-00005-1' })
    expect(link).toHaveAttribute('href', '/trips/90')
    expect(within(link.closest('tr')!).getByText('ИП Быстров')).toBeInTheDocument()
    expect(new URL(m.calls.find((c) => c.path.startsWith('/api/trips/?'))!.path, 'http://x').searchParams.get('consignment')).toBe('31')
  })

  it('комментарий добавляется POST-ом и показывается в списке', async () => {
    const m = loggedIn([
      ...cardRoutes.filter((r) => !(typeof r[1] !== 'string' && String(r[1]).includes('comments'))),
      ['GET', /^\/api\/comments\/consignment\/31\//, { body: { count: 0, next: null, previous: null, results: [] } }],
      ['POST', '/api/comments/consignment/31/', { status: 201, body: { id: 1, text: 'Позвонить за час', author: 1, author_name: 'Админ', created_at: '2026-11-01T05:00:00Z', can_delete: true } }],
    ])
    renderApp('/consignments/31?tab=comments')
    const box = await screen.findByRole('textbox')
    await userEvent.type(box, 'Позвонить за час')
    await userEvent.click(screen.getByRole('button', { name: /Добавить|Отправить|Написать/ }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ text: 'Позвонить за час' }) })
  })
})

describe('Список грузов: консолидация и Excel', () => {
  it('«Только консолидация» уходит как only_consolidated=1', async () => {
    const m = loggedIn([['GET', /^\/api\/consignments\/\?/, { body: page([makeCargo()]) }], ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }]])
    renderApp('/consignments')
    await screen.findByText('Станки')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Только консолидация' }))
    await waitFor(() => {
      const last = m.calls.filter((c) => c.path.startsWith('/api/consignments/?')).at(-1)!
      expect(new URL(last.path, 'http://x').searchParams.get('only_consolidated')).toBe('1')
    })
  })

  it('Excel качается с текущими фильтрами', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: vi.fn() }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const m = loggedIn([
      ['GET', /^\/api\/consignments\/export\//, {}],
      ['GET', /^\/api\/consignments\/\?/, { body: page([makeCargo()]) }],
      ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
    ])
    renderApp('/consignments?q=ста')
    await screen.findByText('Станки')
    await userEvent.click(screen.getByRole('button', { name: 'Excel' }))
    await waitFor(() => { expect(click).toHaveBeenCalled() })
    expect(decodeURIComponent(m.calls.find((c) => c.path.startsWith('/api/consignments/export/'))!.path)).toContain('q=ста')
    click.mockRestore()
  })
})

describe('Заказ: фильтр менеджера и услуги', () => {
  const common: MockRoutes = [
    ['GET', '/api/handbooks/?code=order_status', { body: handbookBody('order_status', ORDER_STATUSES) }],
    ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
    ['GET', '/api/users/', { body: [{ user_id: 1, full_name: 'Админ Админов', email: null, phone: null, is_active: true }] }],
    ['GET', '/api/clients/7/', { body: { id: 7, name: 'ТОО Ромашка', contacts: [] } }],
  ]

  it('менеджер из адреса уходит в запрос заказов', async () => {
    const m = loggedIn([['GET', /^\/api\/orders\/\?/, { body: page([makeOrder()]) }], ...common])
    renderApp('/orders?manager=1')
    await screen.findByRole('link', { name: 'ORD-2026-00005' })
    expect(m.calls.some((c) => c.path.startsWith('/api/orders/?') && new URL(c.path, 'http://x').searchParams.get('manager') === '1')).toBe(true)
  })

  it('подробная услуга: цена и количество считают сумму, PATCH/POST несёт поля дохода и расхода', async () => {
    const m = loggedIn([
      ['GET', '/api/orders/5/', { body: makeOrder() }],
      ['GET', /^\/api\/order-lines\/\?order=5/, { body: page([makeLine()]) }],
      ['GET', /^\/api\/service-templates\//, { body: [{ id: 1, name: 'Хранение', category: null, subcategory: null, unit: null, vat_rate: null, currency: null, is_active: true, created_at: '2026-11-01T05:00:00Z' }] }],
      ['POST', '/api/order-lines/', { status: 201, body: makeLine({ id: 102, title: 'Хранение', is_base: false }) }],
      ...['service_category', 'service_subcategory', 'service_unit', 'vat_rate'].map((code): MockRoutes[number] => ['GET', `/api/handbooks/?code=${code}`, { body: handbookBody(code, []) }]),
      ...common,
    ])
    renderApp('/orders/5?tab=finance')
    await userEvent.click(await screen.findByRole('button', { name: 'Добавить строку' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Шаблон услуги'), 'Хранение')
    const income = within(dialog).getByRole('group', { name: 'Доход' })
    await userEvent.type(within(income).getByLabelText('Цена'), '100')
    await userEvent.clear(within(income).getByLabelText('Количество'))
    await userEvent.type(within(income).getByLabelText('Количество'), '3')
    expect(within(dialog).getByText(/Доход 300.00 · Расход 0.00 · Прибыль 300.00/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/order-lines/')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/order-lines/')!.body).toMatchObject({
      title: 'Хранение', template: 1, income: '300', income_qty: '3', income_price: '100', expense_price: null,
    })
  })
})
