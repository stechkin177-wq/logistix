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
      ['GET', /^\/api\/trip-reports\/\?/, { body: { results: [REPORT], counts: { submitted: 1 } } }],
      ['GET', '/api/trip-reports/7/', { body: REPORT }],
      ['POST', '/api/trip-reports/7/review/', (call: { body?: unknown }) => { body = call.body; return { body: { ...REPORT, status: 'rejected' } } }],
    ] as never, { session: OFFICE })
    renderApp('/reports')
    const row = await screen.findByTestId('report-row')
    expect(within(row).getByText(/TR-3/)).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Открыть' }))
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
})
