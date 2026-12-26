import { screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../../test/harness'
import { renderApp } from '../../../test/renderApp'
import { allItems } from './store'

const REPORT = { id: 7, status: 'draft', trip_id: 3, trip_number: 'TR-3', driver_name: 'Иван', vehicle_plate: '', trip_data: { departed_on: '2026-12-01', arrived_on: '2026-12-02', remaining: {} }, moves: [], submitted_at: null, reviewed_at: null, review_note: '', totals: { by_currency: {}, liters: 0 }, values: {}, schema: [], lines: [] }
const FORM = {
  fields: [{ code: 'cargo_intact', label: 'Груз цел', kind: 'yesno', required: true, options: [] }],
  categories: [{ code: 'ROAD', name: 'Дороги и сборы' }], currencies: [{ code: 'KZT', name: 'Тенге' }], report: REPORT,
  form: { chips: ['Стоянка'], countries: [{ code: 'KZ', name: 'Казахстан' }, { code: 'RU', name: 'Россия' }], reefer: false, last_currency: 'KZT', departed_on: '2026-12-01', arrived_on: '2026-12-02', started: true, completed: true },
}
const SESSION = { modules: ['logistics', 'drivers', 'driver_app'], permissions: ['driver.use'] }

describe('Офлайн-очередь водителя', () => {
  it('отчёт без связи сохраняется на телефоне и уходит кнопкой «Отправить сейчас»', async () => {
    let online = false
    let sent = 0
    loggedIn([
      ['GET', '/api/driver/trips/3/report/', { body: FORM }],
      ['PUT', '/api/driver/trips/3/report/', () => { throw new TypeError('Failed to fetch') }],
      ['POST', '/api/driver/trips/3/report/submit/', () => {
        if (!online) throw new TypeError('Failed to fetch')
        sent += 1
        return { body: { ...REPORT, status: 'submitted' } }
      }],
    ] as never, { session: SESSION })
    renderApp('/driver/trips/3/report')
    await userEvent.selectOptions(await screen.findByLabelText(/Груз цел/), 'yes')
    await userEvent.click(screen.getByRole('button', { name: 'Сдать отчёт' }))
    expect(await screen.findByText(/отчёт сохранён на телефоне/)).toBeInTheDocument()
    const banner = await screen.findByTestId('offline-banner')
    expect(banner).toHaveTextContent('Ждёт отправки: 1')
    expect(screen.getByRole('button', { name: 'Сдать отчёт' })).toBeDisabled()
    expect(sent).toBe(0)
    online = true
    await userEvent.click(screen.getByRole('button', { name: 'Отправить сейчас' }))
    await waitFor(() => { expect(sent).toBe(1) })
    await waitFor(() => { expect(screen.queryByTestId('offline-banner')).not.toBeInTheDocument() })
    expect(await allItems(1)).toHaveLength(0)
  })

  it('отказ сервера помечает элемент ошибкой, его можно убрать', async () => {
    let first = true
    loggedIn([
      ['GET', '/api/driver/trips/3/report/', { body: FORM }],
      ['PUT', '/api/driver/trips/3/report/', () => { throw new TypeError('Failed to fetch') }],
      ['POST', '/api/driver/trips/3/report/submit/', () => {
        if (first) { first = false; throw new TypeError('Failed to fetch') }
        return { status: 400, body: { detail: 'Заполните: Груз цел' } }
      }],
    ] as never, { session: SESSION })
    renderApp('/driver/trips/3/report')
    await userEvent.selectOptions(await screen.findByLabelText(/Груз цел/), 'yes')
    await userEvent.click(screen.getByRole('button', { name: 'Сдать отчёт' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Отправить сейчас' }))
    expect(await screen.findByText(/Заполните: Груз цел/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Убрать' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Убрать' }))
    await waitFor(() => { expect(screen.queryByTestId('offline-banner')).not.toBeInTheDocument() })
  })
})
