import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn, platformLoggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const LISTING = {
  id: 5, company_name: 'ИП Перевозчик', city: 'Алматы', region: 'Алматинская обл.', body_type: 'тент', capacity_kg: 20000, volume_m3: '82.00',
  available_from: '2026-12-10', available_to: null, directions: 'Астана', comment: '', created_at: '2026-12-02T10:00:00Z', expires_at: '2026-12-04T10:00:00Z', contact_opened: false,
}
const MINE = { ...LISTING, views_count: 2, active: true, withdrawn_at: null }
const FORWARDER = { modules: ['logistics', 'forwarding'], permissions: ['board.view', 'carriers.view'] }

describe('Доска свободного транспорта', () => {
  it('экспедитор видит витрину, контакт появляется только по кнопке', async () => {
    loggedIn([
      ['GET', /^\/api\/board\/listings\//, { body: { results: [LISTING] } }],
      ['POST', '/api/board/listings/5/contact/', { body: { phone: '+77001112233', email: '' } }],
    ], { session: FORWARDER })
    renderApp('/board')
    const card = await screen.findByTestId('listing')
    expect(within(card).getByText('Алматы, Алматинская обл.')).toBeInTheDocument()
    expect(within(card).getByText('ИП Перевозчик')).toBeInTheDocument()
    expect(within(card).getByText(/20 т/)).toBeInTheDocument()
    expect(screen.queryByText('+77001112233')).not.toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Показать контакт' }))
    expect(await within(card).findByText('+77001112233')).toBeInTheDocument()
  })

  it('перевозчик публикует: без согласия кнопка отключена, с согласием уходит запрос', async () => {
    let body: Record<string, unknown> | null = null
    loggedIn([
      ['GET', '/api/board/mine/', { body: { results: [] } }],
      ['POST', '/api/board/mine/', (call) => { body = call.body as Record<string, unknown>; return { body: MINE, status: 201 } }],
    ], { session: { modules: ['logistics', 'fleet'], permissions: ['board.publish', 'fleet.view'] } })
    renderApp('/board')
    await userEvent.click(await screen.findByRole('button', { name: 'Готов к погрузке' }))
    await userEvent.type(await screen.findByLabelText(/Город/), 'Алматы')
    const submit = screen.getByRole('button', { name: 'Опубликовать' })
    expect(submit).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox'))
    expect(submit).toBeEnabled()
    await userEvent.type(screen.getByLabelText(/Грузоподъёмность/), '20')
    await userEvent.click(submit)
    await waitFor(() => { expect(body).toMatchObject({ city: 'Алматы', capacity_kg: 20000, consent: true }) })
  })

  it('мои публикации: статус, число открытий контакта, кнопки «Всё ещё свободен» и «Снять»', async () => {
    loggedIn([['GET', '/api/board/mine/', { body: { results: [MINE] } }]], { session: { modules: ['fleet'], permissions: ['board.publish'] } })
    renderApp('/board')
    const card = await screen.findByTestId('my-listing')
    expect(within(card).getByText('Активна')).toBeInTheDocument()
    expect(within(card).getByText(/Контакт открывали: 2/)).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Всё ещё свободен' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Снять' })).toBeInTheDocument()
  })

  it('без права доски пункта меню нет', async () => {
    loggedIn([['GET', /^\/api\/dashboard/, { body: {} }]], { session: { modules: ['logistics', 'forwarding'], permissions: ['orders.view'] } })
    renderApp('/')
    await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(screen.queryByRole('link', { name: 'Свободный транспорт' })).not.toBeInTheDocument()
  })

  it('платформа: владелец меняет срок жизни', async () => {
    platformLoggedIn([
      ['GET', '/api/platform/board/', { body: { enabled: true, ttl_hours: 48, contact_views_per_day: 30, max_active_per_company: 5, active_count: 3 } }],
      ['PATCH', '/api/platform/board/', { body: { enabled: true, ttl_hours: 24, contact_views_per_day: 30, max_active_per_company: 5, active_count: 3 } }],
    ])
    renderApp('/platform/board')
    expect(await screen.findByText('Активных объявлений: 3')).toBeInTheDocument()
    const input = screen.getByLabelText('Срок жизни объявления, часов')
    await userEvent.clear(input)
    await userEvent.type(input, '24')
    await userEvent.tab()
    await waitFor(() => { expect(screen.getByLabelText('Срок жизни объявления, часов')).toHaveValue('24') })
  })
})
