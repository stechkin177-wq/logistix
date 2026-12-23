import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderWithProviders } from '../../test/renderApp'
import { TripMoneyBlock } from './TripMoneyBlock'

const DATA = {
  currency: 'KZT', completed: true, income: [{ order_id: 5, order_number: 'ORD-5', parts: 2, value: '420000.00' }], income_total: '420000.00',
  costs: [{ kind: 'expense', title: 'Топливо', value: '100000.00' }],
  salary: { state: 'ok', amount: '10000.00', currency: 'RUB', value: '56000.00', km: 1200, days: 3, per_km: '5.00', per_day: '0', per_trip: '4000.00', issues: ['no_start'] },
  costs_total: '156000.00', profit: '264000.00', margin_pct: '62.86', issues: [{ code: 'pending', sums: { RUB: '700.00' } }, { code: 'double_salary' }],
}
const show = (body: unknown) => {
  loggedIn([['GET', '/api/trips/4/money/', { body }]] as never)
  renderWithProviders(<TripMoneyBlock tripId={4} />)
  return screen.findByTestId('trip-money')
}

describe('Деньги рейса', () => {
  it('зарплата в расходах с расшифровкой, доля заказа и пометки', async () => {
    const card = await show(DATA)
    expect(card).toHaveTextContent('1/2 заказа')
    expect(card).toHaveTextContent(/Зарплата водителя1.200 км × 5 RUB \+ за рейс 4.000 RUB/)
    expect(card).toHaveTextContent('нет выезда')
    expect(card).toHaveTextContent(/Прибыль.*264.000 KZT/)
    expect(card).toHaveTextContent(/в отчёте водителя: 700 RUB/)
    expect(card).toHaveTextContent('зарплату уже внесли')
  })

  it('без ставки зарплата не считается и ведёт на вкладку «Зарплата», скрытая прибыль не показана', async () => {
    const card = await show({ ...DATA, salary: { state: 'no_rate' }, profit: null, margin_pct: null, issues: [{ code: 'hidden' }] })
    expect(screen.getByRole('link', { name: 'нет ставки, не посчитана' })).toHaveAttribute('href', '/reports?tab=payroll')
    expect(card).not.toHaveTextContent('Рентабельность')
    expect(card).toHaveTextContent('заказы других отделов')
  })
})
