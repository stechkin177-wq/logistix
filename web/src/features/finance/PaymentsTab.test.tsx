import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'
import type { Payment } from './types'

const P: Payment = {
  id: 3, invoice: { id: 1, number: 'СЧ-2026-00001', direction: 'out' }, date: '2026-10-31', amount: '200.00', rate_to_kzt: '1.000000',
  method: 'cash', payment_ref: 'П-7', comment: '', fx_difference_kzt: '0.00', created_at: '2026-10-31T05:00:00Z',
}
const route = (items = [P]): MockRoutes[number] => ['GET', /^\/api\/finance\/payments\/\?/, { body: page(items) }]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Оплаты: журнал', () => {
  it('выводит оплату со ссылкой на счёт и способом', async () => {
    loggedIn([route()])
    renderApp('/finance?tab=payments')
    const link = await screen.findByRole('link', { name: 'СЧ-2026-00001' })
    expect(link).toHaveAttribute('href', '/finance/invoices/1')
    const row = link.closest('tr')!
    expect(within(row).getByText('Наличные')).toBeInTheDocument()
    expect(within(row).getByText('П-7')).toBeInTheDocument()
  })

  it('показывает контрагента, заказ, валюту, остаток и итог; фильтры способа и периода уходят на сервер', async () => {
    const rich: Payment = {
      ...P,
      invoice: { ...P.invoice, currency: 'USD', balance: '300.00', party: { id: 4, name: 'ТОО Ромашка' }, order: { id: 9, number: 'ORD-2026-00009' } },
    }
    const body = { ...page([rich]), totals: { count: 1, by_currency: [{ currency: 'USD', out: '200.00', in: '0.00' }] } }
    const m = loggedIn([['GET', /^\/api\/finance\/payments\/\?/, { body }]])
    const user = userEvent.setup()
    renderApp('/finance?tab=payments&date_from=2026-10-01')
    const row = (await screen.findByRole('link', { name: 'СЧ-2026-00001' })).closest('tr')!
    expect(within(row).getByText('ТОО Ромашка')).toBeInTheDocument()
    expect(within(row).getByRole('link', { name: 'ORD-2026-00009' })).toHaveAttribute('href', '/orders/9')
    expect(within(row).getAllByText(/\$|USD/).length).toBeGreaterThanOrEqual(2)
    const total = screen.getByRole('group', { name: 'Итог по платежам' })
    expect(within(total).getByText('За период')).toBeInTheDocument()
    expect(within(total).getByText(/Получено/)).toBeInTheDocument()
    expect(within(total).getByText('Платежей: 1')).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Способ'), 'cash')
    await waitFor(() => { expect(m.calls.some((c) => c.path.includes('method=cash') && c.path.includes('date_from=2026-10-01'))).toBe(true) })
  })

  it('фильтр направления уходит на сервер', async () => {
    const m = loggedIn([route()])
    const user = userEvent.setup()
    renderApp('/finance?tab=payments')
    await screen.findByRole('link', { name: 'СЧ-2026-00001' })
    await user.selectOptions(screen.getByLabelText('Направление'), 'in')
    await waitFor(() => { expect(m.calls.some((c) => c.path.includes('direction=in'))).toBe(true) })
  })

  it('удаление оплаты подтверждается, без finance.delete кнопки нет', async () => {
    const m = loggedIn([route(), ['DELETE', '/api/finance/payments/3/', { status: 204 }]])
    const user = userEvent.setup()
    renderApp('/finance?tab=payments')
    await user.click(await screen.findByRole('button', { name: 'Удалить оплату от 2026-10-31' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE')).toBe(true) })
  })

  it('без finance.delete кнопки удаления нет', async () => {
    loggedIn([route()], { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'finance.delete') } })
    renderApp('/finance?tab=payments')
    await screen.findByRole('link', { name: 'СЧ-2026-00001' })
    expect(screen.queryByRole('button', { name: /Удалить оплату/ })).not.toBeInTheDocument()
  })

  it('пустой журнал показывает подсказку', async () => {
    loggedIn([route([])])
    renderApp('/finance?tab=payments')
    expect(await screen.findByText('Оплат пока нет')).toBeInTheDocument()
  })
})
