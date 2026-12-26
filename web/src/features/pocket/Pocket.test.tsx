import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const OWNER = {
  modules: ['logistics', 'finance', 'fleet', 'drivers', 'driver_app', 'ocr'],
  permissions: ['driver.use', 'orders.create', 'trips.create', 'finance.view', 'finance.create', 'finance.update', 'fleet.view', 'fleet.create'],
  role: { id: 9, name: 'Владелец-водитель' },
}
const PLAIN = { modules: ['logistics', 'drivers', 'driver_app', 'ocr'], permissions: ['driver.use'], role: { id: 7, name: 'Водитель' } }
const META = {
  categories: [{ code: 'FUEL', name: 'Топливо' }, { code: 'ROAD', name: 'Дороги и сборы' }],
  currencies: ['KZT', 'USD'], base_currency: 'KZT', vehicle: { id: 1, plate: '886AIA14', kind: 'tractor' }, trailer: { id: 2, plate: 'TR123', kind: 'trailer' },
  trips: [{ id: 4, number: 'ORD-1-1' }],
}
const TRIPS_EMPTY: ['GET', RegExp, { body: unknown }][] = [
  ['GET', /^\/api\/driver\/trips\//, { body: { results: [] } }],
]

describe('Карман владельца-водителя', () => {
  it('вкладки: владельцу - Расходы, Машина, Итоги; обычному водителю - только Рейсы, Отчёт, Профиль', async () => {
    loggedIn([...TRIPS_EMPTY], { session: OWNER })
    renderApp('/driver')
    const nav = await screen.findByRole('navigation', { name: 'Разделы приложения водителя' })
    for (const name of ['Рейсы', 'Расходы', 'Машина', 'Итоги', 'Профиль']) expect(within(nav).getByText(name)).toBeInTheDocument()
    expect(within(nav).queryByText('Отчёт')).not.toBeInTheDocument()
  })

  it('владелец-водитель со стартовой страницы попадает в приложение водителя', async () => {
    loggedIn([...TRIPS_EMPTY], { session: OWNER })
    renderApp('/')
    expect(await screen.findByRole('navigation', { name: 'Разделы приложения водителя' })).toBeInTheDocument()
  })

  it('обычный водитель кармана не видит', async () => {
    loggedIn([...TRIPS_EMPTY], { session: PLAIN })
    renderApp('/driver')
    expect(await screen.findByText('Профиль')).toBeInTheDocument()
    expect(screen.queryByText('Отчёт')).not.toBeInTheDocument() // отчёт сдаётся внутри рейса
    expect(screen.queryByText('Расходы')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Новый рейс' })).not.toBeInTheDocument()
  })

  it('быстрый рейс: повтор заполняет форму, отправка создаёт рейс и открывает его', async () => {
    const m = loggedIn(
      [
        ...TRIPS_EMPTY,
        ['GET', '/api/pocket/meta/', { body: META }],
        ['GET', '/api/pocket/trips/recent/', { body: { results: [{ from_city: 'Алматы', to_city: 'Астана', client_name: 'ТОО Кайрат-Трейд', rate: '450000.00', currency: 'KZT' }] } }],
        ['POST', '/api/pocket/trips/', { status: 201, body: { id: 77, number: 'ORD-9-1', status: { id: 1, code: 'PLANNED', name: 'Планируется' }, vehicle_plate: '886AIA14', trailer_plate: 'TR123', from_city: 'Алматы', to_city: 'Астана', starts_at: null, actions: ['start'], odometer_required: true, current_odometer_km: 1, engine_hours_required: false, current_engine_hours: null, reefer_plate: '' } }],
        ['GET', '/api/driver/trips/77/', { body: { id: 77, number: 'ORD-9-1', status: { id: 1, code: 'PLANNED', name: 'Планируется' }, vehicle_plate: '', trailer_plate: '', from_city: 'Алматы', to_city: 'Астана', starts_at: null, actions: [], odometer_required: false, current_odometer_km: null, engine_hours_required: false, current_engine_hours: null, reefer_plate: '', stops: [] } }],
      ],
      { session: OWNER },
    )
    renderApp('/driver')
    await userEvent.click(await screen.findByRole('button', { name: 'Новый рейс' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Повторить' }))
    expect(screen.getByLabelText(/Откуда/)).toHaveValue('Алматы')
    expect(screen.getByLabelText(/Заказчик/)).toHaveValue('ТОО Кайрат-Трейд')
    expect(screen.getByLabelText('Ставка')).toHaveValue('450000')
    await userEvent.click(screen.getByRole('button', { name: 'Создать рейс' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/pocket/trips/')?.body).toMatchObject({ from_city: 'Алматы', to_city: 'Астана', client_name: 'ТОО Кайрат-Трейд', rate: '450000', currency: 'KZT' }) })
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/driver/trips/77/')).toBe(true) })
  })

  it('расходы: итог месяца, ручной расход и удаление', async () => {
    const MONTH = { month: '2026-11', currency: 'KZT', total: '41555.50', shares: [{ category: 'Топливо', amount: '37355.50', percent: 89 }, { category: 'Дороги и сборы', amount: '4200.00', percent: 10 }], results: [{ id: 5, title: 'Платная дорога', category: 'Дороги и сборы', amount: '4200.00', currency: 'KZT', expense_date: '2026-11-20', trip_number: '' }] }
    const m = loggedIn(
      [
        ['GET', '/api/pocket/meta/', { body: META }],
        ['GET', /^\/api\/pocket\/expenses\/\?/, { body: MONTH }],
        ['POST', '/api/pocket/expenses/', { status: 201, body: { id: 9 } }],
        ['DELETE', '/api/pocket/expenses/5/', { status: 204 }],
      ],
      { session: OWNER },
    )
    renderApp('/driver/expenses')
    expect(await screen.findByTestId('expenses-total')).toHaveTextContent('41')
    expect(screen.getByText(/Топливо 89%/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Вручную' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/Сумма/), '1500')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ category: 'FUEL', amount: '1500' }) })
    await userEvent.click(screen.getAllByRole('button', { name: 'Убрать' })[0] as HTMLElement)
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE' && c.path === '/api/pocket/expenses/5/')).toBe(true) })
  })

  it('машина: пробег, срок страховки и запись ТО', async () => {
    const STATE = { vehicle: { id: 1, plate: '886AIA14', kind: 'tractor' }, odometer_km: 104600, next_service: { title: 'Замена масла', due_km: 108000, km_left: 3400, due_date: null, days_left: null }, documents: [{ title: 'ОСАГО', expires_at: '2027-03-14', days_left: 400 }, { title: 'Техосмотр', expires_at: '2026-12-10', days_left: 18 }], history: [{ id: 1, title: 'Замена масла', kind: 'oil', done_date: '2026-10-08', odometer_km: 98400, amount: '42000.00' }] }
    const m = loggedIn(
      [
        ['GET', '/api/pocket/vehicle/', { body: STATE }],
        ['POST', '/api/pocket/vehicle/service/', { status: 201, body: STATE }],
      ],
      { session: OWNER },
    )
    renderApp('/driver/vehicle')
    expect(await screen.findByTestId('odometer')).toHaveTextContent('104')
    expect(screen.getByText(/^Замена масла: через 3.400 км$/)).toBeInTheDocument()
    expect(screen.getByText('через 18 дн.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Записать ТО или ремонт' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/Стоимость/), '42000')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ kind: 'maintenance', amount: '42000' }) })
  })

  it('итоги: прибыль, топливо на 100 км, стоимость километра и рейсы', async () => {
    loggedIn(
      [['GET', /^\/api\/pocket\/summary\//, { body: { month: '2026-11', currency: 'KZT', trips_count: 2, income: '900000.00', expenses: '312400.00', profit: '587600.00', km: 1500, liters: '468.00', fuel_per_100km: '31.20', cost_per_km: '208.27', trips: [{ id: 3, number: 'ORD-1-1', route: 'Алматы → Астана', income: '450000.00', expenses: '100000.00', profit: '350000.00' }] } }]],
      { session: OWNER },
    )
    renderApp('/driver/summary')
    expect(await screen.findByTestId('profit')).toHaveTextContent('587')
    expect(screen.getByText('31.20 л')).toBeInTheDocument()
    expect(screen.getByText('Пройдено за месяц: 1500 км (по официальному пробегу)')).toBeInTheDocument()
    expect(screen.getAllByTestId('summary-trip')).toHaveLength(1)
  })
})
