import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { CURRENCIES, handbookBody } from '../../test/orders'
import { renderApp } from '../../test/renderApp'
import type { ReconcileRow } from './types'

const ROW: ReconcileRow = {
  order: { id: 5, number: 'ORD-2026-00005' }, client: { id: 1, name: 'ТОО Ромашка' }, date: '2026-12-01', currency: 'KZT',
  income: '150000.00', invoiced: '100000.00', income_diff: '50000.00', income_ok: false,
  expense: '0.00', received: '0.00', expense_diff: '0.00', expense_ok: true, drafts: 0, profit: '150000.00', margin_pct: '100.00',
}
const reconcile = (rows: ReconcileRow[]): MockRoutes[number] => [
  'GET', /^\/api\/finance\/reconcile\//, { body: { ...page(rows), summary: { checked: 7, with_diff: rows.length } } },
]
const common = [['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }]] as MockRoutes

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Финансы: сверка', () => {
  it('показывает расхождение, итог проверки и ссылку на заказ', async () => {
    loggedIn([reconcile([ROW]), ...common])
    renderApp('/finance?tab=reconcile')
    expect(await screen.findByRole('link', { name: 'ORD-2026-00005' })).toHaveAttribute('href', '/orders/5?tab=invoices')
    expect(screen.getByText('Проверено заказов: 7, с расхождением: 1')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Прибыль' })).toBeInTheDocument()
    expect(screen.getByText('100 %')).toBeInTheDocument()
  })

  it('по умолчанию период с 1-го числа месяца', async () => {
    const m = loggedIn([reconcile([ROW]), ...common])
    renderApp('/finance?tab=reconcile')
    await screen.findByRole('link', { name: 'ORD-2026-00005' })
    const first = m.calls.find((c) => c.path.startsWith('/api/finance/reconcile/'))!
    expect(new URL(first.path, 'http://x').searchParams.get('date_from')).toMatch(/^\d{4}-\d{2}-01$/)
  })

  it('пустой список показывает «Расхождений нет», допуск и фильтр уходят в запрос', async () => {
    const m = loggedIn([reconcile([]), ...common])
    renderApp('/finance?tab=reconcile')
    expect(await screen.findByText('Расхождений нет')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Допустимая разница'), '10')
    await userEvent.click(screen.getByLabelText('Только расхождения'))
    await waitFor(() => {
      const last = m.calls.filter((c) => c.path.startsWith('/api/finance/reconcile/')).at(-1)
      expect(last?.path).toContain('tolerance=10')
      expect(last?.path).toContain('only_diff=0')
    })
  })
})
