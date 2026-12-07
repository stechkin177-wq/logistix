import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'
import type { LedgerSummary } from './ledgerTypes'

const KZT = { id: 1, code: 'KZT', name: 'Тенге' }
const empty = { count: 0, next: null, previous: null, results: [] }
const engine: MockRoutes[number] = ['GET', '/api/finance/engine/', { body: { engine: 'new', financial_writes_frozen: false, base_currency: KZT } }]
const summary = (over: Partial<LedgerSummary> = {}): MockRoutes[number] => [
  'GET', /^\/api\/finance\/incomes\/summary\//,
  {
    body: {
      base_currency: KZT, income: '1000.00', income_planned: '200.00', expense: '1300.00', difference: '-300.00',
      expense_by_scope: { other: '100.00', carrier: '1200.00' }, expense_needs_review: 0, without_base: 0,
      scopes: ['other', 'carrier'], ...over,
    } satisfies LedgerSummary,
  },
]

afterEach(() => { vi.unstubAllGlobals() })

describe('Мини-дашборд «Доходы / Расходы»', () => {
  it('показывает доход, расход, разницу и разбивку по видам над таблицей расходов', async () => {
    loggedIn([engine, summary(), ['GET', /^\/api\/finance\/expenses\//, { body: empty }]])
    renderApp('/finance?tab=expenses')
    const section = await screen.findByRole('region', { name: 'Итого за период' })
    expect(within(section).getByText('Доход')).toBeInTheDocument()
    expect(within(section).getByText('Расход')).toBeInTheDocument()
    expect(within(section).getByText('Разница')).toBeInTheDocument()
    expect(within(section).getByText(/Перевозчикам:/)).toBeInTheDocument()
    expect(within(section).getByText(/Прочие:/)).toBeInTheDocument()
  })

  it('фильтр «Вид расхода» только если тариф даёт больше одного вида', async () => {
    loggedIn([engine, summary({ scopes: ['other'], expense_by_scope: { other: '1300.00' } }), ['GET', /^\/api\/finance\/expenses\//, { body: empty }]])
    renderApp('/finance?tab=expenses')
    await screen.findByRole('region', { name: 'Итого за период' })
    expect(screen.queryByRole('combobox', { name: 'Вид расхода' })).not.toBeInTheDocument()
  })

  it('предупреждает о записях без курса', async () => {
    loggedIn([engine, summary({ without_base: 2 }), ['GET', /^\/api\/finance\/incomes\/\?/, { body: empty }]])
    renderApp('/finance?tab=incomes')
    expect(await screen.findByText(/Не учтено в итогах \(нет курса\): 2/)).toBeInTheDocument()
  })

  it('«Новая услуга»: заказ выбирается поиском, а не вводом номера', async () => {
    loggedIn([
      engine, summary(), ['GET', /^\/api\/finance\/incomes\/\?/, { body: empty }],
      ['GET', /^\/api\/orders\/\?/, { body: { count: 1, next: null, previous: null, results: [{ id: 7, number: 'ORD-7', client_name: 'ТОО Ромашка' }] } }],
    ], { session: { permissions: ALL_PERMISSIONS } })
    renderApp('/finance?tab=incomes')
    await userEvent.click(await screen.findByRole('button', { name: 'Новая услуга' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByText('Номер заказа (id)')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('combobox', { name: /Заказ/ })).toBeInTheDocument()
  })
})
