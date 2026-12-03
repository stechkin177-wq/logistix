import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const OFFICE = { modules: ['fleet'], permissions: ['fleet.view', 'fleet.update', 'fleet.create'] }
const STATUS_ROW = { rule_id: 1, title: 'Замена масла', vehicle: 5, plate: '111AAA01', state: 'overdue', last_date: '2026-01-01', last_km: 40000, due_date: '2026-07-01', due_km: 50000, current_km: 52000 }
const OVERVIEW = { rules: [STATUS_ROW], in_repair: [{ id: 6, plate: '222BBB01' }], low_stock: [{ id: 1, name: 'Фильтр', unit: 'шт', stock: '1', min_stock: '2' }], open_requests: 2, open_repairs: 1, warranty_soon: [] }

describe('Техобслуживание', () => {
  it('обзор показывает просрочку, а «Выполнено» отправляет пробег', async () => {
    let body: unknown
    loggedIn([
      ['GET', '/api/maintenance/overview/', { body: OVERVIEW }],
      ['POST', '/api/maintenance/rules/1/complete/', (call: { body?: unknown }) => { body = call.body; return { status: 201, body: {} } }],
    ] as never, { session: OFFICE })
    renderApp('/maintenance')
    expect(await screen.findByText('Замена масла')).toBeInTheDocument()
    expect(screen.getByText('Просрочено')).toBeInTheDocument()
    expect(screen.getByText('222BBB01')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Выполнено' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Пробег, км')).toHaveValue('52000')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Выполнено' }))
    await waitFor(() => { expect(body).toEqual({ vehicle: 5, odometer_km: 52000, note: '' }) })
  })

  it('склад: приход запчасти уходит с количеством', async () => {
    let body: unknown
    const part = { id: 1, name: 'Фильтр', sku: '', unit: 'шт', min_stock: '2', stock: '1', low: true, supplier: null, supplier_name: '', is_active: true }
    loggedIn([
      ['GET', '/api/maintenance/overview/', { body: OVERVIEW }],
      ['GET', '/api/maintenance/parts/', { body: { results: [part] } }],
      ['GET', '/api/maintenance/suppliers/', { body: { results: [] } }],
      ['GET', /^\/api\/maintenance\/repairs\//, { body: { results: [], categories: [], vehicles: [] } }],
      ['GET', '/api/maintenance/parts/1/movements/', { body: { results: [] } }],
      ['POST', '/api/maintenance/parts/1/movements/', (call: { body?: unknown }) => { body = call.body; return { status: 201, body: { id: 1, stock: '6' } } }],
    ] as never, { session: OFFICE })
    renderApp('/maintenance')
    await userEvent.click(await screen.findByRole('tab', { name: 'Склад' }))
    expect(await screen.findByText('Мало')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Движение' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/Количество/), '5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(body).toEqual({ kind: 'receipt', quantity: '5', vehicle: null, note: '' }) })
  })

  it('водитель сообщает о поломке из карточки рейса', async () => {
    let body: unknown
    const trip = { id: 3, number: 'TR-3', status: { id: 4, code: 'IN_PROGRESS', name: 'В пути' }, vehicle_plate: '222BBB01', trailer_plate: '', from_city: 'А', to_city: 'Б', starts_at: null, actions: [], odometer_required: false, current_odometer_km: null, engine_hours_required: false, current_engine_hours: null, reefer_plate: '', stops: [], consignments: [] }
    loggedIn([
      ['GET', '/api/driver/trips/3/', { body: trip }],
      ['POST', '/api/driver/breakdown/', (call: { body?: unknown }) => { body = call.body; return { status: 201, body: { id: 9, plate: '222BBB01' } } }],
    ] as never, { session: { modules: ['logistics', 'drivers', 'driver_app'], permissions: ['driver.use'] } })
    renderApp('/driver/trips/3')
    await userEvent.click(await screen.findByRole('button', { name: 'Сообщить о поломке' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Отправить' })).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText(/Что случилось/), 'Стук в подвеске')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Отправить' }))
    await waitFor(() => { expect(body).toEqual({ text: 'Стук в подвеске', trip: 3 }) })
    expect(await screen.findByText(/Заявка отправлена: 222BBB01/)).toBeInTheDocument()
  })
})
