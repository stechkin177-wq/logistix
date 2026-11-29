import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const MODULES = { modules: ['logistics', 'notifications'] }
const N1 = { id: 1, event: 'trip.assigned', title: 'Вам назначен рейс ORD-1-1', body: 'Алматы → Астана', params: { number: 'ORD-1-1', route: 'Алматы → Астана' }, link: '/trips', created_at: '2026-11-21T10:00:00Z', read_at: null }
const N2 = { id: 2, event: 'report.uploaded', title: 'Иванов: Чек АЗС', body: '', params: { driver: 'Иванов', doc_type: 'Чек АЗС', number: '' }, link: '/ocr', created_at: '2026-11-21T09:00:00Z', read_at: '2026-11-21T09:30:00Z' }
const RULES = [
  { event: 'trip.assigned', name: 'Водителю назначен рейс', audience: 'driver', enabled: true, channel_app: true, channel_telegram: true },
  { event: 'report.uploaded', name: 'Водитель отправил отчёт или документ', audience: 'office', enabled: true, channel_app: true, channel_telegram: false },
]

describe('Уведомления', () => {
  it('колокольчик: число непрочитанных, список, переход по ссылке и отметка прочитанным', async () => {
    const m = loggedIn(
      [
        ['GET', '/api/notifications/unread-count/', { body: { count: 1 } }],
        ['GET', /^\/api\/notifications\/\?/, { body: page([N1, N2]) }],
        ['POST', '/api/notifications/1/read/', { body: { updated: 1 } }],
      ],
      { session: MODULES },
    )
    renderApp('/')
    expect(await screen.findByTestId('bell-count')).toHaveTextContent('1')
    await userEvent.click(screen.getByRole('button', { name: 'Уведомления: непрочитанных 1' }))
    const dialog = await screen.findByRole('dialog', { name: 'Уведомления' })
    expect(within(dialog).getByText('Вам назначен рейс ORD-1-1')).toBeInTheDocument()
    expect(within(dialog).getByText('Иванов: Чек АЗС')).toBeInTheDocument()
    expect(within(dialog).queryByText('Рейс')).not.toBeInTheDocument() // без рейса строки «Рейс» нет
    await userEvent.click(within(dialog).getByText('Вам назначен рейс ORD-1-1'))
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/notifications/1/read/')).toBe(true) })
  })

  it('без модуля колокольчика нет', async () => {
    loggedIn([], { session: { modules: ['logistics'] } })
    renderApp('/')
    await screen.findByRole('heading', { level: 1 }).catch(() => null)
    expect(screen.queryByTestId('bell-count')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Уведомления' })).not.toBeInTheDocument()
  })

  it('настройки: личные каналы и правила компании сохраняются', async () => {
    const m = loggedIn(
      [
        ['GET', '/api/notifications/unread-count/', { body: { count: 0 } }],
        ['GET', '/api/notifications/preferences/', { body: { channel_app: true, channel_telegram: true } }],
        ['PUT', '/api/notifications/preferences/', { body: { channel_app: false, channel_telegram: true } }],
        ['GET', '/api/notifications/rules/', { body: { results: RULES } }],
        ['PATCH', '/api/notifications/rules/', { body: { results: RULES } }],
      ],
      { session: { ...MODULES, permissions: ['notifications.manage'] } },
    )
    renderApp('/settings/notifications')
    await userEvent.click(await screen.findByLabelText('Показывать уведомления в приложении (колокольчик)'))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PUT')?.body).toEqual({ channel_app: false, channel_telegram: true }) })
    const rows = await screen.findAllByTestId('rule-row')
    expect(rows).toHaveLength(2)
    await userEvent.click(within(rows[0] as HTMLElement).getByLabelText('Включено'))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ event: 'trip.assigned', enabled: false }) })
  })

  it('без права notifications.manage правил компании нет, личные настройки есть', async () => {
    loggedIn(
      [
        ['GET', '/api/notifications/unread-count/', { body: { count: 0 } }],
        ['GET', '/api/notifications/preferences/', { body: { channel_app: true, channel_telegram: true } }],
      ],
      { session: { ...MODULES, permissions: [] } },
    )
    renderApp('/settings/notifications')
    expect(await screen.findByLabelText('Показывать уведомления в приложении (колокольчик)')).toBeInTheDocument()
    expect(screen.queryByText('Какие события отправлять')).not.toBeInTheDocument()
  })
})
