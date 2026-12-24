import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const SESSION = { modules: ['logistics', 'drivers', 'driver_app'], permissions: ['driver.use'], role: { id: 7, name: 'Водитель' } }
const TRIP = {
  id: 4, number: 'ORD-1-1', status: { id: 3, code: 'ASSIGNED', name: 'Ожидает выезда' }, vehicle_plate: '886AIA14', trailer_plate: '123TT01',
  from_city: 'Алматы', to_city: 'Москва', starts_at: '2026-11-21T04:00:00Z', actions: ['start'], odometer_required: true,
  current_odometer_km: 104000, engine_hours_required: true, current_engine_hours: 10.5, reefer_plate: '123TT01',
}
const DETAIL = {
  ...TRIP,
  stops: [
    { id: 1, kind: 'load', status: 'planned', city: 'Алматы', street: 'ул. Складская 1', contact: '+77001112233', note: '', window_from: '2026-11-21T04:00:00Z', window_to: null, consignment: 'Груз' },
    { id: 2, kind: 'unload', status: 'planned', city: 'Москва', street: '', contact: '', note: 'вход со двора', window_from: '2026-11-25T04:00:00Z', window_to: null, consignment: 'Груз' },
  ],
  consignments: [{ name: 'Запчасти', weight_kg: '1200.00' }],
}

describe('Приложение водителя', () => {
  it('водитель с офисного адреса попадает в свою оболочку и видит рейсы', async () => {
    loggedIn([['GET', /^\/api\/driver\/trips\//, { body: { results: [TRIP] } }]], { session: SESSION })
    renderApp('/?scope=upcoming')
    expect(await screen.findByText('ORD-1-1')).toBeInTheDocument()
    expect(screen.getByText('Алматы → Москва')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Разделы приложения водителя' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Заказы' })).not.toBeInTheDocument() // офисного меню нет
  })

  it('пустой список: понятная подсказка', async () => {
    loggedIn([['GET', /^\/api\/driver\/trips\//, { body: { results: [] } }]], { session: SESSION })
    renderApp('/driver')
    expect(await screen.findByText('Сейчас вы не в рейсе')).toBeInTheDocument()
  })

  it('выезд: ничего вводить не нужно, показан пробег из прошлого рейса; запись уходит без цифр', async () => {
    const m = loggedIn(
      [
        ['GET', '/api/driver/trips/4/', { body: DETAIL }],
        ['POST', '/api/driver/trips/4/action/', { body: { ...DETAIL, status: { id: 4, code: 'IN_PROGRESS', name: 'В пути' }, actions: ['unloading', 'complete'] } }],
        ['GET', /^\/api\/driver\/trips\/\?/, { body: { results: [] } }],
      ],
      { session: SESSION },
    )
    renderApp('/driver/trips/4')
    expect(await screen.findByText('ул. Складская 1')).toBeInTheDocument()
    expect(screen.getByText('вход со двора')).toBeInTheDocument()
    expect(screen.getByText(/Запчасти · 1200.00 кг/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Выехал' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Пробег машины сейчас: 104000 км/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Моточасы установки сейчас: 10.5/)).toBeInTheDocument()
    expect(within(dialog).queryByLabelText(/Пробег/)).not.toBeInTheDocument() // вводить нечего
    await userEvent.click(within(dialog).getByRole('button', { name: 'Подтвердить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({ action: 'start' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument() })
  })

  it('профиль: данные карточки водителя и выход', async () => {
    loggedIn(
      [['GET', '/api/driver/me/', { body: { driver: { id: 1, full_name: 'Иванов Иван', phone: '+77001112233', license_number: 'KZ-1', license_categories: 'C,E', license_expires: '2027-01-01' }, company: { id: 10, name: 'Альфа', language: 'ru' } } }]],
      { session: SESSION },
    )
    renderApp('/driver/profile')
    expect(await screen.findByRole('heading', { name: 'Иванов Иван' })).toBeInTheDocument()
    expect(screen.getByText('+77001112233')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Выйти' })).toBeInTheDocument()
  })

  it('пользователь без права driver.use из области /driver уходит на главную', async () => {
    loggedIn([['GET', /^\/api\/dashboard\//, { body: {} }]], { session: { permissions: ['orders.view'], modules: ['logistics'] } })
    renderApp('/driver')
    await waitFor(() => { expect(screen.queryByRole('navigation', { name: 'Разделы приложения водителя' })).not.toBeInTheDocument() })
  })

  it('офис: доступ в приложение выдаётся паролем и отзывается', async () => {
    const DRIVER = {
      id: 5, full_name: 'Сериков Ерлан', phone: '+77001112233', iin: '', birth_date: null, license_number: '', license_categories: '', license_expires: null,
      status: 'active', user: null, notes: '', documents: [], created_at: '2026-10-01T05:00:00Z', updated_at: '2026-10-01T05:00:00Z',
    }
    const m = loggedIn(
      [
        ['GET', /^\/api\/drivers\/\?/, { body: page([DRIVER]) }],
        ['GET', '/api/drivers/5/', { body: DRIVER }],
        ['POST', '/api/drivers/5/grant-access/', { status: 201, body: { user: 9, login: '+77001112233' } }],
        ['POST', '/api/drivers/5/revoke-access/', { body: { revoked: true } }],
      ],
      { session: { modules: ['logistics', 'drivers', 'documents', 'driver_app'] } },
    )
    renderApp('/drivers')
    await userEvent.click(await screen.findByText('Сериков Ерлан'))
    // доступ выдаётся на странице водителя, вкладка «Основное»
    await screen.findByRole('heading', { name: 'Сериков Ерлан' })
    const drawer = screen.getByRole('tabpanel')
    await userEvent.type(await within(drawer).findByLabelText('Пароль для водителя'), 'Drv-pass-2026!x')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Дать доступ' }))
    expect(await within(drawer).findByText('Доступ выдан: вход по телефону +77001112233')).toBeInTheDocument()
    expect(m.calls.find((c) => c.path === '/api/drivers/5/grant-access/')?.body).toEqual({ password: 'Drv-pass-2026!x' })
    await userEvent.click(within(drawer).getByRole('button', { name: 'Отозвать доступ' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/drivers/5/revoke-access/')).toBe(true) })
    expect(await within(drawer).findByRole('button', { name: 'Дать доступ' })).toBeInTheDocument()
  })

  it('вкладки «Отчёт» нет: отчёт сдаётся в рейсе; несданные - плашка и цифра на «Рейсы», метка на карточке', async () => {
    const done = { ...TRIP, id: 9, number: 'ORD-9', status: { id: 5, code: 'COMPLETED', name: 'Завершён' }, actions: [], report_status: 'none' }
    loggedIn([
      ['GET', /^\/api\/driver\/trips\/\?scope=current/, { body: { results: [done] } }],
      ['GET', '/api/driver/reports/pending/', { body: { count: 2, trip_id: 9 } }],
    ], { session: { ...SESSION, modules: ['logistics', 'drivers', 'driver_app', 'ocr'] } })
    renderApp('/driver')
    expect(await screen.findByTestId('pending-reports')).toHaveTextContent('Не сдано отчётов: 2')
    expect(screen.getByTestId('pending-reports')).toHaveAttribute('href', '/driver/trips/9/report')
    expect(screen.getByTestId('pending-reports-badge')).toHaveTextContent('2')
    expect(screen.getByText('Сдать отчёт')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Отчёт' })).not.toBeInTheDocument()
  })

  it('«Завершил рейс» открывает экран данных рейса: без пробега и моточасов дальше не пройти, потом остаток денег', async () => {
    let done = false
    const detail = () => ({ ...DETAIL, status: { id: 4, code: done ? 'COMPLETED' : 'IN_PROGRESS', name: 'В пути' }, actions: done ? [] : ['complete'], odometer_required: true, engine_hours_required: true, current_odometer_km: 104000 })
    const report = { id: 1, status: 'draft', trip_id: 4, trip_number: 'ORD-1-1', driver_name: '', vehicle_plate: '', submitted_at: null, reviewed_at: null, review_note: '', totals: { by_currency: {}, liters: 0 }, values: {}, schema: [], lines: [], moves: [{ id: 2, kind: 'cash', amount: '100', currency: 'KZT', to_amount: null, to_currency: '', on: '2026-12-01', note: '' }], documents: [], sheet_header: {}, checks: [], updated_at: '1' }
    const m = loggedIn([
      ['GET', '/api/driver/trips/4/', () => ({ body: detail() })],
      ['POST', '/api/driver/trips/4/action/', () => { done = true; return { body: detail() } }],
      ['PUT', '/api/driver/trips/4/report/', (call: { body?: unknown }) => ({ body: { ...report, trip_data: (call.body as { trip_data: unknown }).trip_data } })],
      ['GET', '/api/driver/trips/4/report/', { body: { fields: [], categories: [], currencies: [{ code: 'KZT', name: 'Тенге' }], report, form: { chips: [], countries: [{ code: 'KZ', name: 'Казахстан' }], reefer: true, last_currency: 'KZT', departed_on: null, arrived_on: null, started: true, completed: false } } }],
    ] as never, { session: SESSION })
    renderApp('/driver/trips/4')
    await userEvent.click(await screen.findByRole('button', { name: 'Завершил рейс' }))
    const next = await screen.findByRole('button', { name: 'Дальше' })
    expect(next).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Пробег, км'), '103000')
    await userEvent.type(screen.getByLabelText('Моточасы'), '14,5')
    expect(screen.getByText(/Меньше, чем в начале рейса/)).toBeInTheDocument()
    expect(next).toBeDisabled()
    await userEvent.clear(screen.getByLabelText('Пробег, км'))
    await userEvent.type(screen.getByLabelText('Пробег, км'), '104900')
    await userEvent.click(next)
    expect(await screen.findByRole('heading', { name: 'Сколько денег осталось?' })).toBeInTheDocument()
    expect(m.calls.find((c) => c.path === '/api/driver/trips/4/action/')?.body).toEqual({ action: 'complete', vehicle_km: 104900, engine_hours: 14.5 })
    await userEvent.type(screen.getByLabelText(/Тенге/), '0')
    await userEvent.click(screen.getByRole('button', { name: 'К отчёту' }))
    expect(await screen.findByRole('button', { name: 'Сдать отчёт' })).toBeEnabled()
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PUT' && JSON.stringify(c.body).includes('"remaining":{"KZT":"0"}'))).toBe(true) })
  })

  it('перед «Выехал» - предупреждение о просроченном отчёте; при запрете кнопка недоступна', async () => {
    const planned = { ...DETAIL, status: { id: 2, code: 'ASSIGNED', name: 'Назначен' }, actions: ['start'], odometer_required: false, engine_hours_required: false }
    loggedIn([
      ['GET', '/api/driver/trips/4/', { body: planned }],
      ['GET', '/api/driver/reports/pending/', { body: { count: 1, trip_id: 9, overdue: 1, overdue_number: 'ORD-9', blocked: true } }],
    ], { session: SESSION })
    renderApp('/driver/trips/4')
    await userEvent.click(await screen.findByRole('button', { name: 'Выехал' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText(/Выезд запрещён: сдайте отчёт по рейсу ORD-9/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Подтвердить' })).toBeDisabled()
  })
})
