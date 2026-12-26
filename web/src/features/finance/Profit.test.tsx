import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { CURRENCIES, handbookBody, makeOrder } from '../../test/orders'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'
import { makeTrip } from '../../test/trips'
import type { Activity } from '../company/activity'

const part = (trips: number, income: string, trip_costs: string, other_costs: string, profit: string) => ({ trips, income, trip_costs, other_costs, profit })
const row = (id: number, over: object) => ({
  kind: 'trip', id, to_order: false, number: `R-${String(id)}`, date: '2027-01-08', haul: 'own', plate: '123 ABC 02', driver: 'Иванов Иван', carrier: '', preliminary: null,
  income: '950000.00', cost: '517000.00', profit: '433000.00', earlier: null, ...over,
})
const FULL = {
  period_from: '2027-01-01', period_to: '2027-01-31', full_from: '2027-01-01', full: true, old: null, currency: 'KZT',
  profit: '1316000.00', margin_pct: '27.82', income: '4730000.00', trip_costs: '3174000.00', other_costs: '240000.00',
  costs: [{ kind: 'expense', title: 'Топливо', value: '1174000.00' }, { kind: 'salary', title: '', value: '300000.00' }, { kind: 'carrier', title: '', value: '1700000.00' }],
  other: [{ title: 'Ремонт', value: '180000.00' }, { title: 'Страховка', value: '60000.00' }],
  parts: { own: part(3, '2630000.00', '1474000.00', '240000.00', '916000.00'), hired: part(2, '2100000.00', '1700000.00', '0.00', '400000.00'), rest: part(0, '0.00', '0.00', '0.00', '0.00') },
  trips: 5, preliminary: 1, no_fx: {},
  rows: [row(1, {}), row(2, { haul: 'hired', plate: '', driver: '', carrier: 'ТОО Алатау', income: '900000.00', cost: '700000.00', profit: '200000.00' }), row(3, { preliminary: 'report', profit: '923000.00', earlier: '1000.00' })],
  hidden: null,
  expenses: [{ id: 7, date: '2027-01-12', title: 'Ремонт', category: 'Ремонт', value: '180000.00', vehicle: 4, plate: '456 KZT 02', trip: '' }, { id: 8, date: '2027-01-03', title: 'Страховка КАСКО', category: 'Страховка', value: '60000.00', vehicle: 5, plate: '123 ABC 02', trip: '' }],
}
const SUMMARY = {
  currency: 'KZT', client_debt_kzt: '0.00', overdue_kzt: '0.00', payable_kzt: '0.00', month_profit_kzt: '1316000.00', month_margin_pct: '27.82',
  income_kzt: '4730000.00', expense_kzt: '3414000.00', fx_difference_kzt: '0.00', unconverted: 0,
}
const BOARD = { month: '2027-01', active_orders: 1, completed_orders: 5, clients: 1, carriers: 1, unassigned_orders: 0, orders_by_status: [], trend_since: '2026-12-15', new_clients: 0, new_carriers: 0, top_carriers: [], month_profit: '1316000.00', month_margin_pct: '27.82', currency: 'KZT' }
const session = (activity: Activity) => ({ session: { company: { id: 10, name: 'Альфа', timezone: 'Asia/Almaty', language: 'ru', activity }, modules: ['logistics', 'forwarding', 'finance', 'fleet', 'drivers'], permissions: ALL_PERMISSIONS } })
const routes = (profit: object): MockRoutes => [
  ['GET', /^\/api\/dashboard\/profit\//, { body: profit }],
  ['GET', /^\/api\/finance\/summary\//, { body: SUMMARY }],
  ['GET', '/api/dashboard/summary/', { body: BOARD }],
]
const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\u00a0/g, ' ')

describe('Полная прибыль', () => {
  it('смешанная компания видит, сколько дали свои и наёмные машины', async () => {
    loggedIn(routes(FULL), session('forwarder_carrier'))
    renderApp('/finance/profit')
    const card = await screen.findByTestId('profit-summary')
    expect(text(card)).toMatch(/Прибыль за январь( 2027)?1 316 000 KZT.*Рентабельность 27,8 %/)
    expect(text(card)).toContain('Своя машина2 630 000 − рейсы 1 474 000 − без рейса 240 000916 000')
    expect(text(card)).toContain('Наёмная2 100 000 − 1 700 000400 000')
  })

  it('на дашборде прибыль крупно в тёмной шапке, разбор - по нажатию', async () => {
    loggedIn(routes(FULL), session('forwarder_carrier'))
    renderApp('/')
    const hero = await screen.findByTestId('money-hero')
    expect(text(hero)).toMatch(/Прибыль за январь( 2027)?1 316 000 KZT/)
    expect(within(hero).getByRole('link')).toHaveAttribute('href', '/finance/profit')
  })

  it('перевозчик и экспедитор видят свои слова', async () => {
    loggedIn(routes(FULL), session('carrier'))
    const { unmount } = renderApp('/finance/profit')
    expect(text(await screen.findByTestId('profit-summary'))).toMatch(/Доход4 730 000.*Расходы рейсов.*3 174 000.*Расходы без рейса.*240 000/)
    unmount()
    loggedIn(routes(FULL), session('forwarder'))
    renderApp('/finance/profit')
    expect(text(await screen.findByTestId('profit-summary'))).toMatch(/Цена клиентов4 730 000Оплата перевозчикам1 700 000Другие расходы1 714 000/)
  })

  it('до даты начала карточка прежняя', async () => {
    loggedIn(routes({ period_from: '2026-12-01', period_to: '2026-12-31', full_from: '2027-01-01', full: false }), session('carrier'))
    renderApp('/finance/profit')
    expect(await screen.findByText('Общий расход')).toBeInTheDocument()
    expect(screen.queryByTestId('profit-summary')).not.toBeInTheDocument()
  })

  it('«Из чего сложилась»: рейсы, расходы без рейса и предварительные', async () => {
    loggedIn(routes(FULL), session('forwarder_carrier'))
    renderApp('/finance/profit')
    const trips = await screen.findByRole('region', { name: /^Рейсы, завершённые в январе/ })
    expect(within(trips).getByRole('link', { name: 'R-1' })).toHaveAttribute('href', '/trips/1?tab=finance')
    expect(within(trips).getByText('предварительно')).toBeInTheDocument()
    expect(text(trips)).toContain('Ещё 1 000 посчитано раньше, до 01.01.2027')
    expect(text(trips)).toContain('Итого по рейсам1 556 000')
    const other = screen.getByRole('region', { name: 'Расходы без рейса' })
    expect(text(other)).toMatch(/12\.01Ремонт456 KZT 02−180 000.*Итого−240 000/)
    expect(screen.getByText('1 рейс предварительный: отчёт водителя ещё не принят')).toBeInTheDocument()
    expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && text(el as HTMLElement) === '1 556 000 − 240 000')).toBeInTheDocument()
  })

  it('завершённые заказы с незакрытым рейсом видны под итогом', async () => {
    loggedIn(routes({ ...FULL, waiting: { count: 6, orders: [{ id: 8, number: 'ORD-8' }] } }), session('forwarder_carrier'))
    renderApp('/finance/profit')
    expect(await screen.findByText(/6 завершённых заказов ещё не вошли в прибыль/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'ORD-8' })).toHaveAttribute('href', '/orders/8')
  })

  it('заказ: строки расходов и прибыль рейса, пометка до приёмки отчёта', async () => {
    const own = makeTrip({ carrier: null, carrier_name: null, carrier_price: '0.00', vehicle: 3, vehicle_plate: '123ABC02' })
    loggedIn([
      ['GET', '/api/orders/5/money/', { body: {
        revenue: '950.00', cost: '517.00', costs: [{ kind: 'expense', title: 'Топливо', value: '352.00' }, { kind: 'salary', title: '', value: '165.00' }],
        trips: [{ id: 90, full: true, income: '950.00', cost: '517.00', profit: '433.00', orders: 2, preliminary: 'report' }], preliminary: 'report', no_fx: {},
      } }],
      ['GET', '/api/orders/5/', { body: makeOrder() }],
      ['GET', /^\/api\/trips\/\?/, { body: page([own]) }],
      ['GET', /^\/api\/order-lines\//, { body: page([]) }],
      ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
    ], session('carrier'))
    renderApp('/orders/5?tab=finance')
    const card = await screen.findByTestId('order-money')
    await waitFor(() => { expect(text(card)).toContain('433950 − 517') })
    expect(text(card)).toContain('Топливо352Зарплата водителя165')
    expect(text(card)).toContain('расходы рейса поровну на 2 заказа')
    expect(text(card)).toContain('отчёт водителя ещё не принят')
    expect(within(card).queryByText(/сюда ещё не входят/)).not.toBeInTheDocument()
  })

  it('дата начала меняется в настройках финансов', async () => {
    const m = loggedIn([
      ['GET', '/api/company/settings/', { body: { full_profit_from: '2027-01-01', accounting_start: null } }],
      ['PATCH', '/api/company/settings/', { body: { full_profit_from: '2027-02-01', accounting_start: null } }],
      ['GET', '/api/finance/settings/', { body: { engine: 'legacy', base_currency: null, financial_writes_frozen: false } }],
    ], session('carrier'))
    renderApp('/settings/finance')
    const input = await screen.findByLabelText('Считать по-новому с')
    expect(screen.getByText('Декабрь 2026')).toBeInTheDocument()
    await userEvent.clear(input)
    await userEvent.type(input, '01.02.2027')
    const section = screen.getByRole('region', { name: 'Полная прибыль' })
    await userEvent.click(within(section).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ full_profit_from: '2027-02-01' }) })
    expect(await screen.findByText('Февраль 2027')).toBeInTheDocument()
  })

  it('ремонт: стоимость вносится при завершении и правится потом', async () => {
    const repair = { id: 4, vehicle: 1, plate: '456', kind: 'repair', status: 'done', title: 'Генератор', description: '', category: '', category_name: '', supplier: null, supplier_name: '', planned_date: null, done_date: '2027-01-12', odometer_km: null, warranty_until: null, reported_by: '', created_at: '2027-01-10T00:00:00Z', cost: null, cost_currency: null, paid_on: null }
    const m = loggedIn([
      ['GET', '/api/maintenance/overview/', { body: { rules: [], in_repair: [], low_stock: [], open_requests: 0, open_repairs: 0, warranty_soon: [] } }],
      ['GET', /^\/api\/maintenance\/repairs\//, { body: { results: [repair], categories: [], vehicles: [] } }],
      ['PATCH', '/api/maintenance/repairs/4/', { body: { ...repair, cost: '180000.00' } }],
    ], { session: { modules: ['logistics', 'fleet', 'finance'], permissions: ALL_PERMISSIONS } })
    renderApp('/maintenance')
    await userEvent.click(await screen.findByRole('tab', { name: 'Ремонты' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Стоимость и гарантия: Генератор' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Стоимость'), '180000')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ cost: '180000', cost_currency: 'KZT' }) })
  })
})
