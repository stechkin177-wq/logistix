import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

const phone = vi.hoisted(() => ({ value: false }))
vi.mock('../../shared/hooks/useIsMobile', () => ({ useIsMobile: () => phone.value }))
vi.mock('../gps/GpsMap', () => ({ default: () => <div role="region" aria-label="Карта" /> }))

const STATUSES = [
  { status_id: 1, status: 'Новый', code: 'new', is_final: false, count: 0 },
  { status_id: 2, status: 'В работе', code: 'in_progress', is_final: false, count: 0 },
  { status_id: 3, status: 'Завершён', code: 'completed', is_final: true, count: 0 },
]
const SUMMARY = {
  month: '2026-10', active_orders: 4, completed_orders: 9, clients: 12, carriers: 5, unassigned_orders: 2,
  orders_by_status: [
    { status_id: 1, status: 'Новый', code: 'new', is_final: false, count: 3 },
    { status_id: 2, status: 'В работе', code: 'in_progress', is_final: false, count: 1 },
    { status_id: 3, status: 'Завершён', code: 'completed', is_final: true, count: 0 },
  ],
  trend_since: '2026-09-15', new_clients: 3, new_carriers: 0,
  top_carriers: [
    { carrier_id: 7, name: 'ТОО Барыс', trips: 2, amount: '7500.00' },
    { carrier_id: 8, name: 'ИП Садыков', trips: 1, amount: '2500.00' },
  ],
  top_carriers_currency: 'KZT',
  month_profit: '1234567.80', month_margin_pct: '12.50', currency: 'KZT', excluded_orders: 0,
}

describe('Дашборд', () => {
  const UNIT = { id: 1, unit_id: 'u1', name: 'U1', vehicle: 4, vehicle_plate: '123ABC01', lat: '43.2', lon: '76.9', speed_kmh: 40, position_at: null, location_text: 'Алматы', odometer_km: null, odometer_at: null, fuel_level_l: null, fuel_level_at: null, seen_at: null }
  const mapRoutes = (): MockRoutes => [
    ['GET', '/api/dashboard/summary/', { body: SUMMARY }],
    ['GET', /^\/api\/gps\/units\//, { body: { count: 1, next: null, previous: null, results: [UNIT] } }],
  ]
  const mapSession = { session: { modules: ['logistics', 'fleet', 'gps'], permissions: ALL_PERMISSIONS } }

  it('«Где машины» на телефоне: списком и ссылкой «Открыть карту», без самой карты', async () => {
    phone.value = true
    loggedIn(mapRoutes(), mapSession)
    renderApp('/')
    expect(await screen.findByText('Алматы')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Карта' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Открыть карту' })).toHaveAttribute('href', '/gps')
  })

  it('«Где машины» на компьютере: карта и список, ссылки «Открыть карту» нет', async () => {
    phone.value = false
    loggedIn(mapRoutes(), mapSession)
    renderApp('/')
    expect(await screen.findByRole('region', { name: 'Карта' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Открыть карту' })).not.toBeInTheDocument()
  })

  it('заказы в другой валюте: пометка с числом рядом с прибылью', async () => {
    loggedIn([['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, excluded_orders: 3 } }]], { session: { modules: ['logistics', 'forwarding', 'documents'] } })
    renderApp('/')
    expect(await screen.findByText(/^1\s234\s567,80\sKZT$/)).toBeInTheDocument()
    expect(screen.getByText('В прибыль не вошли заказы в другой валюте (не KZT): 3')).toBeInTheDocument()
  })

  it('новая модель: валюта из ответа (USD), пометка об исключённых записях с суммами в исходной валюте', async () => {
    const excluded = {
      is_partial: true, count: 3, orders: 2,
      prior_base: { count: 2, by_currency: { KZT: { income: '1000.00', expense: '300.00' } } },
      no_rate: { count: 1, by_currency: { EUR: { income: '5.00', expense: '0.00' } } },
    }
    loggedIn([['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, month_profit: '60.00', currency: 'USD', excluded_orders: 2, excluded } }]], { session: { modules: ['logistics', 'forwarding', 'documents'] } })
    renderApp('/')
    expect(await screen.findByText(/^60,00\sUSD$/)).toBeInTheDocument()
    expect(screen.queryByText(/KZT\b.*тенге/)).not.toBeInTheDocument()
    const hint = screen.getByText(/В итог не вошло записей: 3 \(заказов: 2\)/)
    expect(hint).toHaveAttribute('title', expect.stringContaining('В прежней базовой валюте: 2'))
    expect(hint).toHaveAttribute('title', expect.stringContaining('Без курса: 1'))
    expect(hint.getAttribute('title')).toMatch(/KZT доход .*1\s000,00/)
    expect(screen.queryByText(/в другой валюте/)).not.toBeInTheDocument()
  })

  it('без finance.view пометки о валюте нет', async () => {
    loggedIn([['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, month_profit: null, month_margin_pct: null, currency: null, excluded_orders: null } }]])
    renderApp('/')
    expect(await screen.findByText('Активные заказы')).toBeInTheDocument()
    expect(screen.queryByText(/в другой валюте/)).not.toBeInTheDocument()
  })

  it('показывает карточки, все статусы и финансы', async () => {
    loggedIn([['GET', '/api/dashboard/summary/', { body: SUMMARY }]], { session: { modules: ['logistics', 'forwarding', 'documents'] } })
    renderApp('/')
    expect(await screen.findByText('Активные заказы')).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByText(/^1\s234\s567,80\sKZT$/)).toBeInTheDocument()
    expect(screen.queryByText(/в другой валюте/)).not.toBeInTheDocument()
    // маржа - мелким текстом внутри плитки прибыли, отдельной плитки нет
    expect(screen.getByText(/Маржа 12,50 %/)).toBeInTheDocument()
    expect(screen.queryByText('Маржа за месяц')).not.toBeInTheDocument()
    const bars = screen.getByRole('region', { name: 'Заказы по статусам' })
    expect(within(bars).getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByRole('link', { name: /Без перевозчика/ })).toHaveAttribute('href', '/orders?unassigned=1')
  })

  it('«Требует решения»: заказы без машины по одному с кнопкой «Найти», остальное - строкой «Все»; сверху строка «Сейчас»', async () => {
    loggedIn([
      ['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, unassigned_orders: 4 } }],
      ['GET', /^\/api\/orders\/\?/, { body: { count: 4, next: null, previous: null, results: [{ id: 5, number: 'ORD-5', route: 'Костанай → Павлодар' }, { id: 6, number: 'ORD-6', route: 'Алматы → Тараз' }] } }],
      ['GET', /^\/api\/trips\/status-counts\//, { body: { total: 3, consolidated: 0, by_status: [{ status_id: 11, name: 'В пути', code: 'IN_PROGRESS', count: 2 }, { status_id: 10, name: 'Планируется', code: 'PLANNED', count: 1 }] } }],
      ['GET', /^\/api\/consignments\//, { body: { count: 7, next: null, previous: null, results: [] } }],
    ], { session: { modules: ['logistics', 'forwarding'], permissions: ALL_PERMISSIONS } })
    renderApp('/')
    const todo = await screen.findByRole('region', { name: 'Требует решения' })
    await within(todo).findByText('Костанай → Павлодар')
    const rows = within(todo).getAllByRole('listitem')
    expect(within(rows[0] as HTMLElement).getByRole('link', { name: 'Найти' })).toHaveAttribute('href', '/orders/5')
    expect(within(todo).getByRole('link', { name: 'Все' })).toHaveAttribute('href', '/orders?unassigned=1')
    const pulse = await screen.findByRole('region', { name: 'Сейчас' })
    expect(await within(pulse).findByRole('link', { name: /2\s*в пути/ })).toHaveAttribute('href', '/trips?stage=moving')
    expect(within(pulse).getByRole('link', { name: /7\s*грузы без машины/ })).toHaveAttribute('href', '/consignments?withoutTrip=1')
  })

  it('«План погрузок»: машины по дням, ремонт - «нельзя в рейс», грузы без машины отдельной строкой', async () => {
    const days = ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']
    loggedIn([
      ['GET', '/api/dashboard/loads-plan/', { body: { days, vehicles: [
        { id: 1, plate: '111DEM01', sub: 'Сериков Ерлан', blocked: false, blocked_reason: '', trips: [{ id: 7, number: 'R-7', route: 'Шымкент → Караганда', start: '2026-12-18', end: '2026-12-20', moving: true }] },
        { id: 2, plate: '222DEM02', sub: '', blocked: true, blocked_reason: 'repair', trips: [] },
      ], queue: [{ id: 31, order: 5, route: 'Костанай → Павлодар', start: '2026-12-24', end: '2026-12-25' }], queue_total: 2 } }],
    ], { session: { modules: ['logistics', 'fleet'], permissions: ALL_PERMISSIONS } })
    renderApp('/')
    const plan = await screen.findByRole('region', { name: 'План погрузок' })
    expect(await within(plan).findByRole('link', { name: 'Шымкент → Караганда' })).toHaveAttribute('href', '/trips/7')
    expect(within(plan).getByText('В ремонте: в рейс нельзя')).toBeInTheDocument()
    expect(within(plan).getByRole('link', { name: /Нужна машина\s*2 груза/ })).toHaveAttribute('href', '/consignments?withoutTrip=1')
    expect(within(plan).getByRole('link', { name: 'Костанай → Павлодар' })).toHaveAttribute('href', '/orders/5')
  })

  it('плитки ведут в список с готовым фильтром, динамика и топ перевозчиков', async () => {
    loggedIn([['GET', '/api/dashboard/summary/', { body: SUMMARY }]])
    renderApp('/')
    expect(await screen.findByText('Активные заказы')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Активные заказы/ })).toHaveAttribute('href', '/orders?status=1,2')
    expect(screen.getByRole('link', { name: /Завершённые заказы/ })).toHaveAttribute('href', '/orders?status=3')
    expect(screen.getByRole('link', { name: '+3 за 30 дней' })).toHaveAttribute('href', '/clients?created_from=2026-09-15')
    expect(screen.queryByRole('link', { name: /\+0/ })).not.toBeInTheDocument()
    const top = screen.getByRole('region', { name: 'Топ перевозчиков за 30 дней' })
    expect(within(top).getAllByRole('listitem')).toHaveLength(2)
    expect(within(top).getByRole('link', { name: /ТОО Барыс/ })).toHaveAttribute('href', '/trips?carrier=7')
    expect(within(top).getByText(/^7\s500,00\sKZT$/)).toBeInTheDocument()
  })

  it('без finance.view в топе перевозчиков число рейсов вместо суммы', async () => {
    const top_carriers = [{ carrier_id: 7, name: 'ТОО Барыс', trips: 4, amount: null }]
    loggedIn([['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, top_carriers, top_carriers_currency: null, month_profit: null, currency: null, excluded_orders: null } }]])
    renderApp('/')
    const top = await screen.findByRole('region', { name: 'Топ перевозчиков за 30 дней' })
    expect(within(top).getByText('рейсов: 4')).toBeInTheDocument()
  })

  it('без модуля forwarding сервер не отдаёт top_carriers и виджета нет', async () => {
    const noTop: Partial<typeof SUMMARY> = { ...SUMMARY }
    delete noTop.top_carriers
    delete noTop.top_carriers_currency
    loggedIn([['GET', '/api/dashboard/summary/', { body: noTop }]])
    renderApp('/')
    expect(await screen.findByText('Активные заказы')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Топ перевозчиков за 30 дней' })).not.toBeInTheDocument()
  })

  it('нулевые данные: нули, все статусы с нулями и пустое состояние', async () => {
    loggedIn([['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, active_orders: 0, completed_orders: 0, clients: 0, carriers: 0, unassigned_orders: 0, orders_by_status: STATUSES, month_profit: '0.00', month_margin_pct: null, currency: 'KZT', excluded_orders: 0 } }]])
    renderApp('/')
    expect(await screen.findByText('Данных пока нет')).toBeInTheDocument()
    const bars = screen.getByRole('region', { name: 'Заказы по статусам' })
    expect(within(bars).getAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByText(/Маржа/)).not.toBeInTheDocument()
    expect(screen.queryByText('NaN')).not.toBeInTheDocument()
  })

  it('пустое состояние: «Новый заказ» ведёт в список заказов с открытым окном, а не на отдельную страницу', async () => {
    loggedIn([['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, active_orders: 0, completed_orders: 0, clients: 0, carriers: 0, unassigned_orders: 0, orders_by_status: STATUSES, month_profit: '0.00', month_margin_pct: null, currency: 'KZT', excluded_orders: 0 } }]])
    const { router } = renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }))
    expect(router.state.location.pathname).toBe('/orders')
    expect(router.state.location.search).toBe('?new=1')
    expect(await screen.findByRole('dialog', { name: 'Новый заказ' })).toBeInTheDocument()
  })

  it('период выбирается значком-фильтром: уходит в финансовую сводку и запоминается', async () => {
    window.localStorage.removeItem('logistix.dashboard.profitPeriod')
    const m = loggedIn([
      ['GET', /^\/api\/dashboard\/summary\//, { body: SUMMARY }],
      ['GET', /^\/api\/finance\/summary\//, { body: { currency: 'KZT', client_debt_kzt: '0.00', overdue_kzt: '0.00', payable_kzt: '0.00', income_kzt: '900.00', expense_kzt: '300.00', month_profit_kzt: '600.00', month_margin_pct: '66.67', fx_difference_kzt: '0.00', unconverted: 0 } }],
    ])
    renderApp('/')
    expect(await screen.findByText('Общий доход')).toBeInTheDocument()
    expect(screen.getByText('Общий расход')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Выбрать период для финансовых показателей' }))
    await user.click(screen.getByRole('button', { name: 'Год' }))
    await waitFor(() => {
      const last = m.calls.filter((c) => c.path.startsWith('/api/finance/summary/')).at(-1)
      expect(last?.path).toMatch(/date_from=\d{4}-01-01&date_to=\d{4}-12-31/)
    })
    expect(JSON.parse(window.localStorage.getItem('logistix.dashboard.profitPeriod') ?? '{}')).toEqual({ preset: 'year' })
    window.localStorage.removeItem('logistix.dashboard.profitPeriod')
  })

  it('деньги идут выше блока «Работа»', async () => {
    loggedIn([
      ['GET', '/api/dashboard/summary/', { body: SUMMARY }],
      ['GET', /^\/api\/finance\/summary\//, { body: { currency: 'KZT', client_debt_kzt: '0.00', overdue_kzt: '0.00', payable_kzt: '0.00', income_kzt: '1.00', expense_kzt: '0.00', month_profit_kzt: '1.00', month_margin_pct: null, fx_difference_kzt: '0.00', unconverted: 0 } }],
    ])
    renderApp('/')
    const money = await screen.findByRole('region', { name: 'Сводка' })
    const work = screen.getByRole('region', { name: 'Работа' })
    expect(money.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('без finance.view финансовых карточек нет', async () => {
    loggedIn([['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, month_profit: null, month_margin_pct: null, currency: null, excluded_orders: null } }]])
    renderApp('/')
    await screen.findByText(SUMMARY.clients.toString())
    expect(screen.queryByText('Прибыль за месяц')).not.toBeInTheDocument()
    expect(screen.queryByText('Маржа за месяц')).not.toBeInTheDocument()
  })

  it('ошибка загрузки: сообщение и повтор', async () => {
    loggedIn([['GET', '/api/dashboard/summary/', { status: 403, body: { detail: 'x', code: 'module_disabled' } }]])
    renderApp('/')
    expect(await screen.findByText('Модуль не подключён')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument()
  })
})

afterEach(() => {
  phone.value = false
  vi.unstubAllGlobals()
})

describe('Дашборд: финансовые плитки', () => {
  const summaryRoute = ['GET', '/api/dashboard/summary/', { body: SUMMARY }] as MockRoutes[number]
  const finance = { currency: 'KZT', client_debt_kzt: '500000.00', overdue_kzt: '120000.00', payable_kzt: '80000.00', month_profit_kzt: '0.00', month_margin_pct: null, fx_difference_kzt: '0.00', unconverted: 0 }

  it('с finance.view показывает долг клиентов, просрочку и к оплате перевозчикам', async () => {
    loggedIn([summaryRoute, ['GET', '/api/finance/summary/', { body: finance }]])
    renderApp('/')
    const debt = await screen.findByText('Долг клиентов')
    expect(debt.closest('a')).toHaveAttribute('href', '/finance?tab=debts')
    expect(screen.getByText(/500\s000,00/)).toBeInTheDocument()
    expect(screen.getByText('Просрочено').closest('a')).toHaveAttribute('href', '/finance?tab=invoices&status=overdue&direction=out')
    expect(screen.getByText('К оплате перевозчикам')).toBeInTheDocument()
  })

  it('база USD: прибыль в USD, долги по-прежнему в валюте долгов (debts_currency)', async () => {
    loggedIn([
      ['GET', '/api/dashboard/summary/', { body: { ...SUMMARY, month_profit: '60.00', currency: 'USD' } }],
      ['GET', '/api/finance/summary/', { body: { ...finance, currency: 'USD', debts_currency: 'KZT', month_profit_kzt: '60.00' } }],
    ])
    renderApp('/')
    const debt = await screen.findByText('Долг клиентов')
    expect(within(debt.closest('a')!).getByText(/500\s000,00\sKZT/)).toBeInTheDocument()
    expect(screen.getByText(/^60,00\sUSD$/)).toBeInTheDocument()
  })

  it('новая модель: долги и разницы в базовой валюте, реализованная и нереализованная - отдельными плитками', async () => {
    const body = {
      ...finance, currency: 'EUR', base_currency: 'EUR', client_debt_base: '4800.00', overdue_base: '1200.00', payable_base: '900.00',
      fx_realized_base: '120.00', fx_realized_partial: true, fx_unrealized_base: '-30.00', debts_partial: false,
    }
    loggedIn([summaryRoute, ['GET', '/api/finance/summary/', { body }]])
    renderApp('/')
    const debt = await screen.findByText('Долг клиентов')
    expect(within(debt.closest('a')!).getByText(/4\s800,00\sEUR/)).toBeInTheDocument()
    expect(screen.queryByText(/500\s000,00/)).not.toBeInTheDocument()
    const realized = screen.getByText('Курсовая разница реализованная (месяц)').closest('a')!
    const unrealized = screen.getByText('Курсовая разница нереализованная').closest('a')!
    expect(within(realized).getByText(/120,00\sEUR/)).toBeInTheDocument()
    expect(within(unrealized).getByText(/-30,00\sEUR/)).toBeInTheDocument()
    expect(screen.getByText(/Реализованная разница посчитана не по всем оплатам/)).toBeInTheDocument()
    expect(screen.queryByText(/Итого курсовая/i)).not.toBeInTheDocument()
  })

  it('без finance.view плиток нет и запрос не отправляется', async () => {
    const m = loggedIn([summaryRoute], { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'finance.view') } })
    renderApp('/')
    await screen.findByText(SUMMARY.clients.toString())
    expect(screen.queryByText('Долг клиентов')).not.toBeInTheDocument()
    expect(m.calls.some((c) => c.path.startsWith('/api/finance/summary'))).toBe(false)
  })

  it('конструктор: «Настроить» - убрать, поднять, добавить карточку и сохранить за сотрудником', async () => {
    const saved: unknown[] = []
    loggedIn([
      ['GET', '/api/dashboard/summary/', { body: SUMMARY }],
      ['PATCH', '/api/profile/interface/', (call) => { saved.push(call.body); return { body: { nav: {}, table_widths: {}, table_hidden: {}, dashboard: (call.body as { dashboard: unknown }).dashboard } } }],
    ], { session: { modules: ['logistics', 'forwarding', 'documents'], permissions: ALL_PERMISSIONS } })
    renderApp('/')
    const user = userEvent.setup()
    expect(await screen.findByRole('region', { name: 'Заказы по статусам' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Настроить' }))
    // без модуля автопарка и водителей «Сроки и ТО» не добавить - подсказка, какой модуль нужен
    expect(screen.getByText(/нужен модуль: Автопарк или Водители/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Убрать «Требует решения»' }))
    await user.click(screen.getByRole('button', { name: 'Поднять «Топ перевозчиков»' }))
    await user.click(screen.getByRole('button', { name: /Добавить карточку|Требует решения/ }))
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(saved).toHaveLength(1) })
    expect(saved[0]).toEqual({ dashboard: { cards: ['pulse', 'loads', 'work', 'cargo', 'docs', 'top', 'status', 'todo'], sizes: {} } })
    expect(await screen.findByRole('button', { name: 'Настроить' })).toBeInTheDocument()
  })


  it('карточки «Ближайшие погрузки» и «Где грузы»: опоздание, этапы со ссылкой в список грузов', async () => {
    const logistics = {
      loads: [
        { id: 1, consignment: 11, name: 'Мука', order: 'З-1', city: 'Шымкент', window_from: '2026-12-17T09:00:00Z', window_to: null, arrived: false, late: true, url: '/consignments/11' },
        { id: 2, consignment: 12, name: 'Сахар', order: 'З-2', city: 'Тараз', window_from: '2026-12-19T09:00:00Z', window_to: null, arrived: true, late: false, url: '/consignments/12' },
      ],
      cargo: { counts: { planned: 3, in_transit: 2, at_stop: 1, in_storage: 0 }, items: [{ id: 12, name: 'Сахар', order: 'З-2', status: 'at_stop', city: 'Тараз', url: '/consignments/12' }] },
    }
    loggedIn([['GET', '/api/dashboard/summary/', { body: SUMMARY }], ['GET', '/api/dashboard/logistics/', { body: logistics }]], { session: { modules: ['logistics', 'forwarding'], permissions: ALL_PERMISSIONS } })
    renderApp('/')
    const loads = await screen.findByRole('region', { name: 'Ближайшие погрузки' })
    expect(await within(loads).findByText('опаздывает')).toBeInTheDocument()
    expect(within(loads).getByText('на месте')).toBeInTheDocument()
    expect(within(loads).getByRole('link', { name: /Шымкент/ })).toHaveAttribute('href', '/consignments/11')
    const cargo = screen.getByRole('region', { name: 'Где грузы' })
    expect(within(cargo).getByRole('link', { name: /2\s*В пути/ })).toHaveAttribute('href', '/consignments?location=in_transit')
    expect(within(cargo).getByText('в Тараз')).toBeInTheDocument()
  })


  it('карточки «Машины сейчас» и «Водители»: число по каждому статусу со ссылкой в отфильтрованный список', async () => {
    const counts: Record<string, number> = { active: 7, repair: 2, inactive: 1, on_leave: 3 }
    const byStatus = (call: { path: string }) => ({ body: { count: counts[new URL(call.path, 'http://x').searchParams.get('status') ?? ''] ?? 0, next: null, previous: null, results: [] } })
    loggedIn([
      ['GET', /^\/api\/vehicles\/\?/, byStatus],
      ['GET', /^\/api\/drivers\/\?/, byStatus],
      ['GET', /^\/api\/(fleet|drivers)\/reminders\//, { body: { count: 0, results: [] } }],
    ], { session: { modules: ['fleet', 'drivers'], permissions: ALL_PERMISSIONS } })
    renderApp('/')
    const now = await screen.findByRole('region', { name: 'Машины сейчас' })
    expect(await within(now).findByRole('link', { name: /7\s*В работе/ })).toHaveAttribute('href', '/vehicles?status=active')
    expect(within(now).getByRole('link', { name: /2\s*В ремонте/ })).toHaveAttribute('href', '/vehicles?status=repair')
    const drv = screen.getByRole('region', { name: 'Водители' })
    expect(await within(drv).findByRole('link', { name: /3\s*В отпуске/ })).toHaveAttribute('href', '/drivers?status=on_leave')
  })


  it('карточки «Прибыль по машинам», «Свой парк и перевозчики», «Топливо», «Не хватает документов»', async () => {
    const money = {
      currency: 'KZT', period_from: '2026-12-01', period_to: '2026-12-31', skipped: 0, vehicles_total: 2,
      vehicles: [{ vehicle: 1, plate: '111AAA01', trips: 2, profit: '700.00' }, { vehicle: 2, plate: '222BBB02', trips: 1, profit: '-50.00' }],
      own: { trips: 3, profit: '650.00' }, hired: { trips: 1, profit: '200.00' },
    }
    const fuel = { days: 30, results: [{ vehicle: 1, plate: '111AAA01', liters: '450', km: 1000, per100: '45.0', usual: '35.0', high: true }] }
    const docs = { checks: ['cmr', 'invoice', 'act'], count: 1, results: [{ id: 5, number: 'З-5', client: 'ТОО Ромашка', missing: ['cmr', 'act'], url: '/orders/5' }] }
    loggedIn([
      ['GET', '/api/dashboard/summary/', { body: SUMMARY }],
      ['GET', /^\/api\/dashboard\/fleet-money\//, { body: money }],
      ['GET', '/api/dashboard/fuel/', { body: fuel }],
      ['GET', '/api/dashboard/docs/', { body: docs }],
      ['PATCH', '/api/profile/interface/', { body: {} }],
    ], { session: { modules: ['logistics', 'forwarding', 'finance', 'fleet'], permissions: ALL_PERMISSIONS, interface: { nav: {}, table_widths: {}, dashboard: { cards: ['veh', 'own', 'fuel', 'docs'] } } } })
    renderApp('/')
    const veh = await screen.findByRole('region', { name: 'Прибыль по машинам' })
    expect(await within(veh).findByRole('link', { name: /111AAA01/ })).toHaveAttribute('href', '/vehicles?q=111AAA01')
    expect(within(veh).getByText(/^-50,00\sKZT$/)).toBeInTheDocument()
    const own = screen.getByRole('region', { name: 'Прибыль: свой парк и перевозчики' })
    expect(within(own).getByText('Свой транспорт')).toBeInTheDocument()
    expect(within(own).getByText(/^650,00\sKZT$/)).toBeInTheDocument()
    const fuelCard = screen.getByRole('region', { name: 'Топливо' })
    expect(await within(fuelCard).findByText('45,0 л/100 км')).toBeInTheDocument()
    expect(within(fuelCard).getByText('Выше обычного у 1 машины')).toBeInTheDocument()
    const docsCard = screen.getByRole('region', { name: 'Не хватает документов' })
    expect(await within(docsCard).findByRole('link', { name: /З-5.*CMR.*Акт/ })).toHaveAttribute('href', '/orders/5')
  })

})
