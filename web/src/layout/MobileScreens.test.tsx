import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { page } from '../test/fixtures'
import { loggedIn, type MockRoutes } from '../test/harness'
import { handbookBody } from '../test/orders'
import { ALL_PERMISSIONS } from '../test/permissions'
import { renderApp } from '../test/renderApp'
import { TRIP_STATUSES, makeTrip } from '../test/trips'

vi.mock('../shared/hooks/useIsMobile', () => ({ useIsMobile: () => true }))

const plan = { from: 'Алматы', to: 'Москва', load: '2026-01-02', unload: '2026-01-09', late: 3 }
const TRIP = makeTrip({ status: 22, status_name: 'В пути', status_code: 'IN_PROGRESS', driver: 4, driver_phone: '+77010000000', carrier: null, carrier_name: null, plan })
const session = (modules: string[]) => ({ session: { company: { id: 10, name: 'Альфа', timezone: 'Asia/Almaty', language: 'ru' }, modules, permissions: ALL_PERMISSIONS } })
const ALL = ['logistics', 'forwarding', 'finance', 'fleet', 'drivers', 'ocr', 'documents']
const report = { id: 1, status: 'submitted', trip_id: 90, trip_number: 'R-1', route: 'Алматы → Москва', driver_name: 'Иванов', vehicle_plate: '1', submitted_at: '2026-12-24T05:00:00Z', totals: {}, returns_count: 0, warnings: 2 }
const routes: MockRoutes = [
  ['GET', '/api/trips/free-vehicles/', { body: { results: [{ id: 3, plate: '222AAA02', name: 'DAF XF', driver: '' }] } }],
  ['GET', /^\/api\/trips\/status-counts\//, { body: { total: 9, active: 1, consolidated: 0, by_status: [{ status_id: 21, name: 'Планируется', code: 'PLANNED', count: 2 }] } }],
  ['GET', /^\/api\/trips\/\?/, { body: page([TRIP]) }],
  ['GET', '/api/trips/90/', { body: TRIP }],
  ['GET', '/api/handbooks/?code=trip_status', { body: handbookBody('trip_status', TRIP_STATUSES) }],
  ['GET', /^\/api\/driver-advances\/\?trip=90/, { body: { results: [{ id: 1, amount: '100000', currency: 'KZT' }, { id: 2, amount: '50000', currency: 'KZT' }] } }],
  ['GET', /^\/api\/trip-reports\//, { body: { results: [report, { ...report, id: 2, status: 'accepted', driver_name: 'Петров', warnings: 0 }], counts: {} } }],
  ['GET', '/api/finance/summary/', { body: { currency: 'KZT', client_debt_kzt: '900.00', payable_kzt: '400.00', month_profit_kzt: '5.00', overdue_kzt: '0.00' } }],
  ['GET', '/api/finance/debts/clients/', { body: { results: [{ id: 7, name: 'ТОО Ромашка', balance_kzt: '900.00', by_currency: {}, next_due: '2020-01-01' }] } }],
  ['GET', '/api/finance/debts/carriers/', { body: { results: [{ id: 8, name: 'ИП Быстров', balance_kzt: '400.00', by_currency: {}, next_due: '2099-12-30' }] } }],
]

describe('Телефон руководителя: рейсы, рейс, отчёты, деньги', () => {
  it('рейсы: сразу те, что в рейсе; карточка - маршрут, опоздание; «Свободны» - машины', async () => {
    const m = loggedIn(routes, session(ALL))
    renderApp('/trips')
    expect(await screen.findByRole('link', { name: 'Алматы → Москва' })).toHaveAttribute('href', '/trips/90')
    expect(screen.getAllByText('Опаздывает на 3 дня').length).toBeGreaterThan(0)
    expect(m.calls.filter((c) => c.path.startsWith('/api/trips/?')).every((c) => c.path.includes('stage=active'))).toBe(true)
    await userEvent.click(await screen.findByRole('button', { name: /Свободны\s*1/ }))
    expect(await screen.findByRole('link', { name: /222AAA02/ })).toHaveAttribute('href', '/vehicles/3')
    await userEvent.click(screen.getByRole('button', { name: 'Все' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path.startsWith('/api/trips/?') && !c.path.includes('stage='))).toBe(true) })
  })

  it('рейсы экспедитора без парка: вместо «Свободны» - «Ждут погрузки»', async () => {
    const m = loggedIn(routes, session(['logistics', 'forwarding', 'finance']))
    renderApp('/trips')
    await userEvent.click(await screen.findByRole('button', { name: /Ждут погрузки/ }))
    await waitFor(() => { expect(m.calls.some((c) => c.path.includes('stage=waiting'))).toBe(true) })
    expect(screen.queryByRole('button', { name: /Свободны/ })).not.toBeInTheDocument()
    expect(m.calls.some((c) => c.path.includes('free-vehicles'))).toBe(false)
  })

  it('рейс: один экран - звонок, выдано водителю, отчёт и одна главная кнопка', async () => {
    loggedIn(routes, session(ALL))
    renderApp('/trips/90')
    expect(await screen.findByRole('heading', { name: 'Алматы → Москва' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Позвонить водителю' })).toHaveAttribute('href', 'tel:+77010000000')
    expect(await screen.findByRole('button', { name: /Выдано водителю\s*150\s000\sKZT/ })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /Отчёт\s*Не сходится/ })).toHaveAttribute('href', '/reports?open=1')
    expect(await screen.findByRole('button', { name: 'Завершить рейс' })).toBeInTheDocument() // в справочнике теста нет «Выгрузка»
  })

  it('отчёты: сначала на проверке, «Не сходится» красным, ниже принятые; принятый уходит в архив', async () => {
    const m = loggedIn([['POST', '/api/trip-reports/2/archive/', { body: {} }], ...routes], session(ALL))
    renderApp('/reports')
    const rows = await screen.findAllByTestId('report-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent(/Иванов.*Алматы → Москва, 24\.12.*Не сходится/)
    expect(rows[1]).toHaveTextContent(/Петров.*Принят/)
    expect(screen.getByRole('region', { name: 'Принятые' })).toContainElement(rows[1]!)
    expect(within(rows[0]!).queryByRole('button', { name: 'В архив' })).not.toBeInTheDocument()
    await userEvent.click(within(rows[1]!).getByRole('button', { name: 'В архив' }))
    await waitFor(() => { expect(m.count('POST', '/api/trip-reports/2/archive/')).toBe(1) })
    await userEvent.click(screen.getByRole('button', { name: 'Архив отчётов' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path.includes('archived=1'))).toBe(true) })
  })

  it('деньги: нажатие на сумму переключает список должников', async () => {
    loggedIn(routes, session(ALL))
    renderApp('/finance')
    expect(await screen.findByRole('link', { name: /ТОО Ромашка\s*просрочен/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Мы должны/ }))
    const list = await screen.findByRole('list', { name: 'Долги' })
    expect(await within(list).findByRole('link', { name: /ИП Быстров\s*до 30\.12/ })).toBeInTheDocument()
  })
})
