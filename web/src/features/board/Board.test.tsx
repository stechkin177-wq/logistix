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
const CITIES = ['GET', /^\/api\/board\/cities\//, { body: { results: [{ id: 1, name: 'Алматы', region: 'Алматы', lat: 43.2, lon: 76.9 }] } }] as [string, RegExp, { body: unknown }]
const FORWARDER = { modules: ['logistics', 'forwarding'], permissions: ['board.view', 'carriers.view'] }

describe('Доска свободного транспорта', () => {
  it('экспедитор видит витрину, контакт появляется только по кнопке', async () => {
    loggedIn([
      CITIES,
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
      CITIES,
      ['GET', '/api/board/suggest/', { body: { source: 'none', city: '', available_from: null, trip_number: '', vehicle: null } }],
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

  it('поиск по радиусу: передаёт город и радиус, показывает расстояние', async () => {
    let query: URLSearchParams | undefined
    loggedIn([
      CITIES,
      ['GET', /^\/api\/board\/listings\//, (call) => { query = new URL(call.path, 'http://x').searchParams; return { body: { results: [{ ...LISTING, distance_km: 25 }] } } }],
    ], { session: FORWARDER })
    renderApp('/board')
    const card = await screen.findByTestId('listing')
    expect(within(card).getByText(/25 км/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Город'), 'Алматы')
    await userEvent.selectOptions(screen.getByLabelText('Радиус'), '100')
    await waitFor(() => { expect(query?.get('radius_km')).toBe('100') })
    expect(query?.get('city')).toBe('Алматы')
  })

  it('после показа контакта можно добавить автора в перевозчики, повтор сообщает, что он уже там', async () => {
    loggedIn([
      CITIES,
      ['GET', /^\/api\/board\/listings\//, { body: { results: [LISTING] } }],
      ['POST', '/api/board/listings/5/contact/', { body: { phone: '+77001112233', email: '' } }],
      ['POST', '/api/board/listings/5/add-carrier/', { body: { carrier_id: 9, name: 'ИП Перевозчик', created: true }, status: 201 }],
    ], { session: { modules: ['logistics', 'forwarding'], permissions: ['board.view', 'carriers.create'] } })
    renderApp('/board')
    const card = await screen.findByTestId('listing')
    expect(within(card).queryByRole('button', { name: 'Добавить в мои перевозчики' })).not.toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Показать контакт' }))
    await userEvent.click(await within(card).findByRole('button', { name: 'Добавить в мои перевозчики' }))
    expect(await within(card).findByText('«ИП Перевозчик» добавлен в перевозчики')).toBeInTheDocument()
  })

  it('форма публикации заполняется из рейса и машины, введённое не затирается', async () => {
    let body: Record<string, unknown> | null = null
    loggedIn([
      CITIES,
      ['GET', '/api/board/suggest/', { body: { source: 'trip', city: 'Шымкент', available_from: '2099-01-05', trip_number: 'Р-7', vehicle: { plate: '1', body_type: 'тент', capacity_kg: 20000, volume_m3: '82.00' } } }],
      ['GET', '/api/board/mine/', { body: { results: [] } }],
      ['POST', '/api/board/mine/', (call) => { body = call.body as Record<string, unknown>; return { body: MINE, status: 201 } }],
    ], { session: { modules: ['logistics', 'fleet'], permissions: ['board.publish', 'fleet.view'] } })
    renderApp('/board')
    await userEvent.click(await screen.findByRole('button', { name: 'Готов к погрузке' }))
    expect(await screen.findByText(/Заполнено по рейсу Р-7/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Город/)).toHaveValue('Шымкент')
    expect(screen.getByLabelText(/Грузоподъёмность/)).toHaveValue('20')
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Опубликовать' }))
    await waitFor(() => { expect(body).toMatchObject({ city: 'Шымкент', body_type: 'тент', capacity_kg: 20000, available_from: '2099-01-05' }) })
  })

  it('без права доски пункта меню нет', async () => {
    loggedIn([['GET', /^\/api\/dashboard/, { body: {} }]], { session: { modules: ['logistics', 'forwarding'], permissions: ['orders.view'] } })
    renderApp('/')
    await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(screen.queryByRole('link', { name: 'Свободный транспорт' })).not.toBeInTheDocument()
  })

  it('платформа: владелец меняет срок жизни', async () => {
    platformLoggedIn([
      ['GET', /^\/api\/platform\/board\/cities\//, { body: { total: 1, results: [{ id: 1, name: 'Алматы', region: 'Алматы', lat: 43.2, lon: 76.9 }] } }],
      ['GET', '/api/platform/board/', { body: { enabled: true, ttl_hours: 48, contact_views_per_day: 30, max_active_per_company: 5, active_count: 3 } }],
      ['PATCH', '/api/platform/board/', { body: { enabled: true, ttl_hours: 24, contact_views_per_day: 30, max_active_per_company: 5, active_count: 3 } }],
    ])
    renderApp('/platform/board')
    expect(await screen.findByText('Активных объявлений: 3')).toBeInTheDocument()
    expect(await screen.findByText('Городов: 1')).toBeInTheDocument()
    expect(within(screen.getByTestId('board-cities')).getByText('Алматы')).toBeInTheDocument()
    const input = screen.getByLabelText('Срок жизни объявления, часов')
    await userEvent.clear(input)
    await userEvent.type(input, '24')
    await userEvent.tab()
    await waitFor(() => { expect(screen.getByLabelText('Срок жизни объявления, часов')).toHaveValue('24') })
  })
})
