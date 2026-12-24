import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const row = (line: number, title: string, options: string[]) => ({
  line, report: 7, trip_number: 'TR-3', driver_name: 'Иван', title, date: '2026-12-01', amount: '9000.00', currency: 'KZT', options, reason: 'записано 9 000 KZT', booked: true,
})
const LIST = ['GET', /^\/api\/trip-reports\/(\?|$)/, { body: { results: [], counts: {} } }]

describe('Валюта в принятых отчётах', () => {
  it('исправляются только отмеченные строки, валюту можно выбрать', async () => {
    let body: unknown
    loggedIn([
      LIST,
      ['GET', '/api/trip-reports/currency/', { body: { results: [row(1, 'Заправка', ['RUB', 'CNY']), row(2, 'Дороги', ['RUB'])] } }],
      ['POST', '/api/trip-reports/currency/', (call: { body?: unknown }) => { body = call.body; return { body: { fixed: 1, returned: ['TR-3'], errors: [] } } }],
    ] as never, { session: { modules: ['drivers', 'finance'], permissions: ['ocr.view', 'ocr.update', 'finance.create'] } })
    renderApp('/reports')
    await userEvent.click(await screen.findByRole('button', { name: 'Показать' }))
    const [first, second] = screen.getAllByTestId('currency-row')
    await userEvent.selectOptions(within(first!).getByRole('combobox'), 'CNY')
    await userEvent.click(within(second!).getByRole('checkbox'))
    expect(body).toBeUndefined()
    await userEvent.click(screen.getByRole('button', { name: 'Исправить: 1' }))
    await waitFor(() => { expect(body).toEqual({ items: [{ line: 1, currency: 'CNY' }] }) })
    expect(await screen.findByText(/Вернули на проверку: TR-3/)).toBeInTheDocument()
  })

  it('без права вносить расходы полосы нет', async () => {
    loggedIn([LIST] as never, { session: { modules: ['drivers', 'finance'], permissions: ['ocr.view', 'ocr.update'] } })
    renderApp('/reports')
    await screen.findByText('Отчёты по рейсам')
    expect(screen.queryByRole('button', { name: 'Показать' })).toBeNull()
  })
})
