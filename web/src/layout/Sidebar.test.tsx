import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { setTokens, getAccess } from '../shared/auth/tokens'
import { mockFetch } from '../test/fetchMock'
import { BRANDING, makeSession } from '../test/fixtures'
import { renderApp } from '../test/renderApp'
import { ALL_PERMISSIONS } from '../test/permissions'

const base = (session = makeSession()) =>
  [
    ['GET', /^\/api\/branding\//, { body: BRANDING }],
    ['GET', '/api/company/branding/', { body: BRANDING }],
    ['GET', '/api/session/', { body: session }],
    ['GET', '/api/dashboard/summary/', { status: 403, body: { detail: 'x', code: 'permission_denied' } }],
  ] as Parameters<typeof mockFetch>[0]

describe('Sidebar', () => {
  it('показывает меню по правам и модулям; настройки - одна строка, подразделы на странице настроек', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    const perms = ALL_PERMISSIONS.filter((p) => p !== 'users.view')
    mockFetch([...base(makeSession({ permissions: perms })), ['GET', /^\/api\/company\//, { body: {} }]])
    renderApp('/settings/company')
    const nav = await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(within(nav).getByText('Клиенты')).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Настройки' })).toHaveAttribute('href', '/settings')
    expect(within(nav).queryByText('Роли и права')).not.toBeInTheDocument()
    const settings = await screen.findByRole('navigation', { name: 'Разделы настроек' })
    expect(within(settings).getByRole('link', { name: 'Роли и права' })).toHaveAttribute('href', '/settings/roles')
    // слева одна навигация с группами, «Данные и документы» тоже в ней; в основном меню подразделов нет
    expect(within(settings).getByText('Данные и документы')).toBeInTheDocument()
    expect(within(settings).getByRole('link', { name: 'Справочники' })).toHaveAttribute('href', '/settings/handbooks')
    expect(within(nav).queryByRole('link', { name: 'Справочники' })).not.toBeInTheDocument()
    expect(within(settings).queryByText('Пользователи')).not.toBeInTheDocument()
  })

  it('счётчики у «Заказы» и «Рейсы» - активные, без завершённых и отменённых', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    mockFetch([
      ...base(),
      ['GET', /^\/api\/orders\/status-counts\//, { body: { total: 7, unassigned: 1, by_status: [{ status_id: 1, code: 'in_progress', is_final: false, count: 4 }, { status_id: 2, code: 'completed', is_final: true, count: 3 }] } }],
      ['GET', /^\/api\/trips\/status-counts\//, { body: { total: 5, consolidated: 0, by_status: [{ status_id: 9, code: 'IN_PROGRESS', count: 2 }, { status_id: 10, code: 'COMPLETED', count: 3 }] } }],
      ['GET', /^\/api\//, { body: {} }],
    ])
    renderApp('/settings/company')
    const nav = await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(await within(nav).findByLabelText('4 активных заказа')).toHaveTextContent('4')
    expect(await within(nav).findByLabelText('2 рейса в работе')).toHaveTextContent('2')
  })

  it('«Найти всё»: результаты по группам вместо меню, переход по записи, очистка возвращает меню', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    const found = {
      q: 'ром',
      groups: [
        { key: 'orders', total: 7, items: [{ id: 5, title: 'З-0005', subtitle: 'ТОО Ромашка · Новый', url: '/orders/5' }] },
        { key: 'clients', total: 1, items: [{ id: 3, title: 'ТОО Ромашка', subtitle: '123456789012', url: '/clients/3' }] },
      ],
    }
    const m = mockFetch([...base(), ['GET', /^\/api\/search\//, { body: found }], ['GET', /^\/api\/orders\/5\//, { status: 404, body: { detail: 'x' } }]])
    renderApp('/')
    const user = userEvent.setup()
    const field = await screen.findByRole('searchbox', { name: 'Найти всё' })
    await user.type(field, 'р')
    expect(screen.getByText(/хотя бы 2 символа/)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Основное меню' })).not.toBeInTheDocument()
    await user.type(field, 'ом')
    expect(await screen.findByText('ТОО Ромашка · Новый')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Заказы/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Все 7' })).toHaveAttribute('href', '/orders?q=%D1%80%D0%BE%D0%BC')
    expect(m.calls.some((c) => c.path === '/api/search/?q=%D1%80%D0%BE%D0%BC')).toBe(true)
    await user.click(screen.getByRole('link', { name: /З-0005/ }))
    // после перехода поле очищено и меню снова на месте
    expect(await screen.findByRole('navigation', { name: 'Основное меню' })).toBeInTheDocument()
    expect(field).toHaveValue('')
  })

  it('на телефоне посередине нижней панели «+» открывает выбор, что создать (у кого есть право)', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    mockFetch([...base(), ['GET', /^\/api\/orders\//, { body: { count: 0, next: null, previous: null, results: [] } }]])
    const { router } = renderApp('/')
    const bar = await screen.findByRole('navigation', { name: 'Быстрая навигация' })
    const user = userEvent.setup()
    await user.click(within(bar).getByRole('button', { name: 'Создать' }))
    await user.click(await screen.findByRole('button', { name: 'Заказ' }))
    await waitFor(() => { expect(router.state.location.pathname + router.state.location.search).toBe('/orders?new=1') })
    expect(within(bar).queryByRole('link', { name: 'Финансы' })).not.toBeInTheDocument()
  })

  it('корзина - обычный пункт меню', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    mockFetch([...base(), ['GET', /^\/api\/trash\//, { body: { count: 0, next: null, previous: null, results: [] } }]])
    renderApp('/')
    const nav = await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(within(nav).getByRole('link', { name: 'Корзина' })).toHaveAttribute('href', '/trash')
  })

  it('без модуля logistics прячет клиентов и заказы', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    mockFetch(base(makeSession({ modules: ['fleet', 'finance'] })))
    renderApp('/')
    const nav = await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(within(nav).queryByText('Клиенты')).not.toBeInTheDocument()
    expect(within(nav).queryByText('Заказы')).not.toBeInTheDocument()
    expect(within(nav).getByText('Финансы')).toBeInTheDocument()
    expect(within(nav).queryByText('Документы')).not.toBeInTheDocument() // отдельный модуль documents
  })

  it('переключатель компании вызывает switch-company и сбрасывает кэш', async () => {
    setTokens({ access: 'old', refresh: 'oldr' })
    let current = 10
    const m = mockFetch([
      ...base(),
      [
        'POST',
        '/api/auth/switch-company/',
        (call) => {
          current = (call.body as { company_id: number }).company_id
          return { body: { access: 'new-access', refresh: 'new-refresh', companies: [] } }
        },
      ],
    ])
    // сессия зависит от выбранной компании
    const sessions = {
      10: makeSession({ companies: [{ id: 10, name: 'Альфа' }, { id: 20, name: 'Бета' }] }),
      20: makeSession({
        company: { id: 20, name: 'Бета', timezone: 'Asia/Almaty', language: 'ru' },
        companies: [{ id: 10, name: 'Альфа' }, { id: 20, name: 'Бета' }],
      }),
    }
    const original = m.fn.getMockImplementation()!
    m.fn.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : ''
      if (url === '/api/session/') {
        return new Response(JSON.stringify(sessions[current as 10 | 20]), { status: 200 })
      }
      return original(input, init)
    })
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Меню профиля' }))
    const select = await screen.findByLabelText('Компания')
    await userEvent.setup().selectOptions(select, 'Бета')
    await waitFor(() => {
      expect(getAccess()).toBe('new-access')
    })
    const call = m.calls.find((c) => c.path === '/api/auth/switch-company/')
    expect(call?.body).toEqual({ company_id: 20 })
    expect(window.sessionStorage.getItem('logistix.refresh')).toBe('new-refresh')
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLSelectElement>('Компания').value).toBe('20')
    })
  })

  it('с одной компанией показывает название без выпадающего списка', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    mockFetch(base())
    renderApp('/')
    await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(screen.queryByLabelText('Компания')).not.toBeInTheDocument()
    expect(screen.getAllByText('Альфа').length).toBeGreaterThan(0)
  })

  it('выход очищает токены и ведёт на /login', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    const m = mockFetch([...base(), ['POST', '/api/auth/logout/', { status: 204 }]])
    const { router } = renderApp('/')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Меню профиля' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Выйти' }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/login')
    })
    // сервер отзывает токены (с токеном выходящего пользователя), затем они удаляются локально
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/auth/logout/' && c.method === 'POST')).toBe(true) })
    expect(getAccess()).toBeNull()
    expect(window.sessionStorage.getItem('logistix.refresh')).toBeNull()
  })

  it('оформление компании берётся из сессии даже без company.view', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    const perms = ALL_PERMISSIONS.filter((p) => p !== 'company.view')
    const m = mockFetch(
      base(
        makeSession({
          permissions: perms,
          branding: { app_name: 'Мой бренд', logo_url: null, primary_color: '#aa0000', theme: 'light' },
        }),
      ),
    )
    renderApp('/')
    await screen.findByRole('navigation', { name: 'Основное меню' })
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--brand-500')).toBe('#aa0000')
    })
    // название раздела впереди, название приложения в конце: «Дашборд · Мой бренд»
    expect(document.title).toMatch(/Мой бренд$/)
    expect(screen.getAllByText('Мой бренд').length).toBeGreaterThan(0)
    expect(m.calls.some((c) => c.path === '/api/company/branding/')).toBe(false)
  })

  it('личная настройка: порядок, скрытие и разделитель применяются к меню', async () => {
    setTokens({ access: 'a', refresh: 'r' })
    mockFetch([
      ...base(makeSession({ permissions: ALL_PERMISSIONS, interface: { nav: { items: [{ key: 'carriers' }, { divider: 'd1' }, { key: 'clients' }], hidden: ['orders'] }, table_widths: {} } })),
      ['GET', /^\/api\/company\//, { body: {} }],
    ])
    renderApp('/')
    const nav = await screen.findByRole('navigation', { name: 'Основное меню' })
    const links = within(nav).getAllByRole('link').map((a) => a.textContent)
    expect(links.indexOf('Перевозчики')).toBeGreaterThanOrEqual(0)
    expect(links.indexOf('Перевозчики')).toBeLessThan(links.indexOf('Клиенты'))
    expect(within(nav).queryByRole('link', { name: 'Заказы' })).not.toBeInTheDocument()
    expect(within(nav).getByRole('separator')).toBeInTheDocument()
  })
})
