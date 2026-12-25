import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Activity } from '../features/company/activity'
import { makeInvoice } from '../test/finance'
import { page } from '../test/fixtures'
import { loggedIn, type MockRoutes } from '../test/harness'
import { ALL_PERMISSIONS } from '../test/permissions'
import { renderApp } from '../test/renderApp'

const phone = vi.hoisted(() => ({ value: true }))
vi.mock('../shared/hooks/useIsMobile', () => ({ useIsMobile: () => phone.value }))

const DRAFT = makeInvoice({ status: 'draft', display_status: 'draft', number: '' })
const routes: MockRoutes = [
  ['GET', /^\/api\/finance\/invoices\/\?.*status=draft/, { body: page([DRAFT]) }],
  ['GET', /^\/api\/finance\/invoices\/\?/, { body: page([]) }],
  ['GET', '/api/dashboard/summary/', { status: 403, body: { detail: 'x', code: 'permission_denied' } }],
]
const session = (activity: Activity, modules: string[]) => ({ session: { company: { id: 10, name: 'Альфа', timezone: 'Asia/Almaty', language: 'ru', activity }, modules, permissions: ALL_PERMISSIONS } })
const ALL = ['logistics', 'forwarding', 'finance', 'fleet', 'drivers', 'ocr', 'documents']

beforeEach(() => { phone.value = true })

describe('Телефон руководителя', () => {
  it('нижняя полоса: перевозчик видит отчёты, экспедитор - заказы', async () => {
    loggedIn(routes, session('carrier', ALL.filter((m) => m !== 'forwarding')))
    const { unmount } = renderApp('/menu')
    const bar = await screen.findByRole('navigation', { name: 'Быстрая навигация' })
    expect(within(bar).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/trips', '/reports', '/menu'])
    unmount()
    loggedIn(routes, session('forwarder', ['logistics', 'forwarding', 'finance']))
    renderApp('/menu')
    const other = await screen.findByRole('navigation', { name: 'Быстрая навигация' })
    expect(within(other).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/trips', '/orders', '/menu'])
  })

  it('меню: разделы плитками, без тех, что уже на полосе; у финансов - сколько счетов ждёт отправки', async () => {
    loggedIn(routes, session('forwarder_carrier', ALL))
    renderApp('/menu')
    const menu = (await screen.findAllByRole('navigation', { name: 'Основное меню' })).at(-1) as HTMLElement // первое - боковое меню компьютера (скрыто стилями)
    expect(await within(menu).findByRole('link', { name: /Финансы\s*1 счёт к отправке/ })).toHaveAttribute('href', '/finance')
    expect(within(menu).getByRole('link', { name: 'Настройки' })).toHaveAttribute('href', '/settings')
    expect(within(menu).queryByRole('link', { name: 'Рейсы' })).not.toBeInTheDocument()
  })

  it('на компьютере страницы «Меню» нет: открывается дашборд', async () => {
    phone.value = false
    loggedIn(routes, session('carrier', ALL))
    const { router } = renderApp('/menu')
    await waitFor(() => { expect(router.state.location.pathname).toBe('/') })
  })

  it('«+»: заказ, рейс, клиент, перевозчик, счёт, аванс, ТО - без расхода и фото, их вносит водитель', async () => {
    loggedIn(routes, session('forwarder_carrier', ALL))
    const { router } = renderApp('/menu')
    await userEvent.click(await screen.findByRole('button', { name: 'Создать' }))
    const dialog = await screen.findByRole('dialog', { name: 'Создать' })
    await within(dialog).findByLabelText('1 счёт готов к отправке')
    expect(within(dialog).getAllByRole('listitem').map((li) => (li.textContent ?? '').replace(/\d/g, ''))).toEqual(['Заказ', 'Рейс', 'Клиент', 'Перевозчик', 'Счёт', 'Аванс', 'Запись в ТО'])
    await userEvent.click(within(dialog).getByRole('button', { name: /Счёт/ }))
    expect(router.state.location.pathname).toBe('/finance/ready')
  })

  it('готовый счёт: подтверждение и выставление', async () => {
    const m = loggedIn([...routes, ['POST', '/api/finance/invoices/1/issue/', { body: makeInvoice() }]], session('forwarder_carrier', ALL))
    renderApp('/finance/ready')
    await userEvent.click(await screen.findByRole('button', { name: /^Отправить счёт/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Выставить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/finance/invoices/1/issue/')).toBe(true) })
  })
})
