import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { makeSession, page } from '../../test/fixtures'
import { loggedIn, platformLoggedIn, type MockRoutes } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const PLAN = (over = {}) => ({
  code: 'start', name: 'Старт', description: '', billing_type: 'monthly', price: '0.00', currency: 'KZT', sort_order: 10,
  status: 'active', is_default: true, limits: { max_vehicles: 5 }, modules: ['logistics', 'fleet'], features: {},
  archived_at: null, free_period_days: 365, limit_warn_percent: 80, subscriptions_count: 3, ...over,
})
const CATALOG = {
  modules: [
    { code: 'logistics', name: 'Перевозки', description: '', requires: [], status: 'available' },
    { code: 'finance', name: 'Финансы', description: '', requires: ['logistics'], status: 'available' },
    { code: 'fleet', name: 'Автопарк', description: '', requires: [], status: 'available' },
  ],
  features: [
    { code: 'multi_branch', module: 'core', kind: 'bool', name: 'Несколько филиалов', description: '' },
    { code: 'analytics_level', module: 'analytics', kind: 'level', name: 'Аналитика', description: '', levels: ['basic', 'full'] },
  ],
  limits: [
    { code: 'max_vehicles', name: 'Техника', unit: 'ед.', scope: 'total', enforced: true },
    { code: 'max_orders_per_month', name: 'Заказы в месяц', unit: 'шт.', scope: 'month', enforced: true },
  ],
}
const base: MockRoutes = [
  ['GET', '/api/platform/plans/', { body: [PLAN(), PLAN({ code: 'pro', name: 'Профи', status: 'draft', is_default: false, subscriptions_count: 0, sort_order: 20 })] }],
  ['GET', '/api/platform/catalog/', { body: CATALOG }],
]

describe('Панель платформы', () => {
  it('в меню компании нет платформенных разделов', async () => {
    loggedIn([...base])
    renderApp('/')
    const nav = await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(within(nav).queryByText('Подписки')).not.toBeInTheDocument()
    expect(within(nav).queryByText('История изменений')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Рабочее пространство' })).not.toBeInTheDocument()
  })

  it('у платформенной роли в меню компании есть переход в Центр управления', async () => {
    loggedIn([...base], { session: { user: { id: 1, email: 'a@x.kz', phone: null, full_name: 'А', platform_role: 'owner' } } })
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Меню профиля' }))
    const switcher = await screen.findByRole('group', { name: 'Рабочее пространство' })
    expect(within(switcher).getByRole('button', { name: 'Администратор компании' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(switcher).getByRole('button', { name: 'Владелец платформы' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('владельцу переход в Центр управления требует свежий код TOTP и отправляет его', async () => {
    const m = loggedIn(
      [
        ['POST', '/api/auth/switch-company/', { body: { access: 'p', refresh: 'pr', context: 'platform', platform_role: 'owner', companies: [] } }],
        ['GET', '/api/platform/session/', { body: { context: 'platform', user: { id: 1, email: 'o@x.kz', phone: null, full_name: '', platform_role: 'owner' }, permissions: ['platform.read'], companies: [] } }],
        ...base,
      ],
      { session: { user: { id: 1, email: 'a@x.kz', phone: null, full_name: 'А', platform_role: 'owner', platform_totp: true } } },
    )
    const { router } = renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Меню профиля' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Владелец платформы' }))
    const dialog = await screen.findByRole('dialog')
    expect(m.calls.some((c) => c.path === '/api/auth/switch-company/')).toBe(false) // без кода запроса нет
    await userEvent.type(within(dialog).getByLabelText('Код из приложения'), '123456')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Подтвердить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/auth/switch-company/')?.body).toEqual({ context: 'platform', code: '123456' }) })
    await waitFor(() => { expect(router.state.location.pathname).toMatch(/^\/platform/) })
  })

  it('Центр управления: свой интерфейс с разделами платформы, без меню компании', async () => {
    platformLoggedIn([...base])
    renderApp('/platform')
    const nav = await screen.findByRole('navigation', { name: 'Центр управления' })
    expect(within(nav).queryByText('Дашборд')).not.toBeInTheDocument()  // главная открывается по умолчанию и по нажатию на «Logistix»
    expect(screen.getAllByRole('link', { name: /Logistix/ })[0]).toHaveAttribute('href', '/platform/dashboard')
    // разделы управления - прямо в левой панели
    for (const name of ['Подписки', 'Тарифы', 'История изменений', 'Мессенджеры', 'Номера', 'Регистрация', 'Доска', 'Запросы мест']) expect(within(nav).getByText(name)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Основное меню' })).not.toBeInTheDocument()
    // имя и роль в блоке аккаунта идут отдельными строками
    expect(await screen.findByText('Владелец')).toBeInTheDocument()
    expect(screen.getAllByText('Владелец платформы').length).toBeGreaterThan(0)
  })

  it('профиль: вход с кодом OTP отключается кодом из приложения и включается обратно', async () => {
    const m = platformLoggedIn([
      ...base,
      ['GET', '/api/platform/otp/', { body: { otp_required: true, otp_connected: true } }],
      ['POST', '/api/platform/otp/', { body: { otp_required: false, otp_connected: true } }],
    ])
    renderApp('/platform')
    await userEvent.click(await screen.findByRole('button', { name: 'Меню профиля' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Вход с кодом OTP' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText(/запрашивается код/)).toBeInTheDocument()
    const off = within(dialog).getByRole('button', { name: 'Отключить код OTP' })
    expect(off).toBeDisabled() // без 6 цифр кода отключить нельзя
    await userEvent.type(within(dialog).getByLabelText('Код из приложения'), '123456')
    await userEvent.click(off)
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/platform/otp/')?.body).toEqual({ required: false, code: '123456' }) })
    expect(await within(dialog).findByText(/только по паролю/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Включить код OTP' })).toBeInTheDocument()
  })

  it('несколько компаний аккаунта: «Администратор компании» выбирается из списка', async () => {
    platformLoggedIn([...base, ['POST', '/api/auth/switch-company/', { body: { access: 'c', refresh: 'cr', context: 'company', companies: [] } }], ['GET', '/api/session/', { body: makeSession() }]], { companies: [{ id: 10, name: 'Альфа' }, { id: 11, name: 'Бета' }] })
    renderApp('/platform/plans')
    const select = await screen.findByLabelText('Открыть компанию…')
    await userEvent.selectOptions(select, '11')
    await waitFor(() => { expect(screen.getByRole('navigation', { name: 'Основное меню' })).toBeInTheDocument() })
  })

  it('аккаунт владельца без компании: «Администратор компании» недоступен', async () => {
    platformLoggedIn([...base], { companies: [] })
    renderApp('/platform/plans')
    const switcher = await screen.findByRole('group', { name: 'Рабочее пространство' })
    expect(within(switcher).getByRole('button', { name: 'Администратор компании' })).toBeDisabled()
  })

  it('платформенный контекст не открывает страницы компании', async () => {
    platformLoggedIn([...base])
    const { router } = renderApp('/orders')
    await screen.findByRole('navigation', { name: 'Центр управления' })
    await waitFor(() => { expect(router.state.location.pathname).toBe('/platform/dashboard') })
  })

  it('пользователь компании не попадает в Центр управления', async () => {
    const m = loggedIn([...base])
    const { router } = renderApp('/platform/plans')
    await screen.findByRole('navigation', { name: 'Основное меню' })
    await waitFor(() => { expect(router.state.location.pathname).toBe('/') })
    expect(m.calls.some((c) => c.path === '/api/platform/plans/')).toBe(false)
  })

  it('переход в компанию из Центра управления и обратно меняет контекст', async () => {
    const m = platformLoggedIn(
      [
        ...base,
        ['POST', '/api/auth/switch-company/', { body: { access: 'c', refresh: 'cr', context: 'company', companies: [] } }],
        ['GET', '/api/session/', { body: makeSession() }],
      ],
      { companies: [{ id: 10, name: 'Альфа' }] },
    )
    const { router } = renderApp('/platform/plans')
    const switcher = await screen.findByRole('group', { name: 'Рабочее пространство' })
    expect(within(switcher).getByRole('button', { name: 'Владелец платформы' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(within(switcher).getByRole('button', { name: 'Администратор компании' }))
    await waitFor(() => { expect(router.state.location.pathname).toBe('/') })
    expect(m.calls.find((c) => c.path === '/api/auth/switch-company/')!.body).toEqual({ company_id: 10 })
    expect(await screen.findByRole('navigation', { name: 'Основное меню' })).toBeInTheDocument()
  })

  it('список тарифов: статусы, по умолчанию, действия и смена порядка', async () => {
    const m = platformLoggedIn([...base, ['POST', '/api/platform/plans/reorder/', { body: [] }], ['POST', '/api/platform/plans/pro/publish/', { body: PLAN() }]])
    renderApp('/platform/plans')
    const table = await screen.findByRole('list', { name: 'Тарифы' })
    expect(await within(table).findByText('Старт')).toBeInTheDocument()
    expect(within(table).getByText('по умолчанию')).toBeInTheDocument()
    expect(within(table).getByText('черновик')).toBeInTheDocument()
    // у тарифа по умолчанию нет «В архив» и «Убрать»
    expect(within(table).getAllByRole('button', { name: 'В архив' })).toHaveLength(1)
    await userEvent.click(within(table).getByRole('button', { name: 'Ниже: Старт' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/platform/plans/reorder/')).toBe(true) })
    expect(m.calls.find((c) => c.path === '/api/platform/plans/reorder/')!.body).toEqual({ codes: ['pro', 'start'] })
    await userEvent.click(within(table).getByRole('button', { name: 'Опубликовать' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/platform/plans/pro/publish/')).toBe(true) })
  })

  it('создание тарифа: модули тянут зависимости, лимиты и функции уходят одним запросом', async () => {
    const m = platformLoggedIn([...base, ['POST', '/api/platform/plans/', { status: 201, body: PLAN({ code: 'gold' }) }]])
    renderApp('/platform/plans')
    await userEvent.click((await screen.findAllByRole('button', { name: 'Новый тариф' }))[0]!)
    const drawer = await screen.findByRole('dialog')
    await userEvent.type(within(drawer).getByLabelText(/Код/), 'gold')
    await userEvent.type(within(drawer).getByLabelText(/Название/), 'Золото')
    await userEvent.click(within(drawer).getByRole('tab', { name: 'Опции' }))
    await userEvent.click(await within(drawer).findByLabelText(/Финансы/))  // тянет «Перевозки»
    expect(within(drawer).getByLabelText(/Перевозки/)).toBeChecked()
    expect(within(drawer).getByLabelText('Аналитика')).toBeDisabled()  // нужен модуль analytics
    await userEvent.click(within(drawer).getByLabelText('Несколько филиалов'))
    await userEvent.click(within(drawer).getByRole('tab', { name: 'Лимиты' }))
    await userEvent.type(await within(drawer).findByLabelText('Техника'), '7')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/platform/plans/')).toBe(true) })
    const body = m.calls.find((c) => c.method === 'POST' && c.path === '/api/platform/plans/')!.body as Record<string, unknown>
    expect(body).toMatchObject({ code: 'gold', name: 'Золото', features: { multi_branch: true }, limits: { max_vehicles: 7, max_orders_per_month: null } })
    expect((body.modules as string[]).sort()).toEqual(['finance', 'logistics'])
  })

  it('снятие модуля убирает зависящие от него модули', async () => {
    platformLoggedIn([...base])
    renderApp('/platform/plans')
    await userEvent.click(await screen.findByRole('button', { name: 'Старт (start)' }))
    const drawer = await screen.findByRole('dialog')
    await userEvent.click(within(drawer).getByRole('tab', { name: 'Опции' }))
    await userEvent.click(await within(drawer).findByLabelText(/Финансы/))
    expect(within(drawer).getByLabelText(/Перевозки/)).toBeChecked()
    await userEvent.click(within(drawer).getByLabelText(/Перевозки/))
    expect(within(drawer).getByLabelText(/Финансы/)).not.toBeChecked()  // зависимый модуль снят
  })

  it('ошибка сервера при сохранении показывается в панели', async () => {
    platformLoggedIn([...base, ['PATCH', '/api/platform/plans/start/', { status: 400, body: { detail: 'В тариф нужно добавить зависимости: finance -> logistics', code: 'plan_modules_incomplete' } }]])
    renderApp('/platform/plans')
    await userEvent.click(await screen.findByRole('button', { name: 'Старт (start)' }))
    const drawer = await screen.findByRole('dialog')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Сохранить' }))
    expect(await within(drawer).findByText(/нужно добавить зависимости/)).toBeInTheDocument()
  })

  it('подписка компании: анализ последствий и смена тарифа с периодом', async () => {
    const SUB = { company: 7, plan: 'start', status: 'active', is_free_period: true, starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-01-01T00:00:00Z',
      current_period: { plan: 'start', reason: 'start', starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-01-01T00:00:00Z', price: '0.00', currency: 'KZT', is_free: true },
      periods: [{ plan: 'start', reason: 'start', starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-01-01T00:00:00Z', price: '0.00', currency: 'KZT' }] }
    const PREVIEW = { from_plan: 'start', to_plan: 'pro', price: { current_period: '0.00', new: '500.00', currency: 'KZT' }, lost_modules: ['fleet'], gained_modules: ['finance'],
      lost_features: [], gained_features: [], limits_exceeded: [{ code: 'max_vehicles', name: 'Техника', usage: 4, old_limit: 5, new_limit: 2 }], limits_tightened: [] }
    const m = platformLoggedIn([
      ['GET', /^\/api\/platform\/companies\/\?/, { body: page([{ id: 7, name: 'ТОО Альфа', plan: 'start', plan_name: 'Старт', status: 'active', is_free_period: true, ends_at: '2027-01-01T00:00:00Z' }]) }],
      ['GET', '/api/platform/subscriptions/7/', { body: SUB }],
      ['GET', /^\/api\/platform\/subscriptions\/7\/change-plan\/preview\//, { body: PREVIEW }],
      ['POST', '/api/platform/subscriptions/7/change-plan/', { body: SUB }],
      ...base,
    ])
    renderApp('/platform/companies')
    await userEvent.click(await screen.findByRole('button', { name: 'ТОО Альфа' }))
    const drawer = await screen.findByRole('dialog')
    await userEvent.selectOptions(await within(drawer).findByLabelText('Новый тариф'), 'pro')
    const impact = await within(drawer).findByRole('group', { name: 'Последствия смены' })
    expect(within(impact).getByText(/Закроются модули.*fleet/)).toBeInTheDocument()
    expect(within(impact).getByText(/Техника: использовано 4, новый лимит 2 — данные сохранятся/)).toBeInTheDocument()
    await userEvent.selectOptions(within(drawer).getByLabelText('Период'), 'restart')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Применить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/platform/subscriptions/7/change-plan/' && c.method === 'POST')).toBe(true) })
    expect(m.calls.find((c) => c.path === '/api/platform/subscriptions/7/change-plan/' && c.method === 'POST')!.body).toEqual({ plan: 'pro', period: 'restart', paid: true })
  })

  it('блокировка с причиной и отметка оплаты периода', async () => {
    const row = { id: 31, plan: 'start', reason: 'renewal', starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-01-01T00:00:00Z', price: '5000.00', currency: 'KZT', is_free: false, paid_at: null }
    const SUB = { company: 7, plan: 'start', status: 'active', status_manual: 'active', is_free_period: false, starts_at: row.starts_at, ends_at: row.ends_at, current_period: row, periods: [row] }
    const m = platformLoggedIn([
      ['GET', /^\/api\/platform\/companies\/\?/, { body: page([{ id: 7, name: 'ТОО Альфа', plan: 'start', plan_name: 'Старт', status: 'active', is_free_period: false, ends_at: row.ends_at }]) }],
      ['GET', '/api/platform/subscriptions/7/', { body: SUB }],
      ['POST', '/api/platform/subscriptions/7/block/', { body: { ...SUB, status: 'blocked', status_manual: 'blocked' } }],
      ['POST', '/api/platform/subscriptions/7/periods/31/paid/', { body: SUB }],
      ...base,
    ])
    renderApp('/platform/companies')
    await userEvent.click(await screen.findByRole('button', { name: 'ТОО Альфа' }))
    const drawer = await screen.findByRole('dialog')
    expect(await within(drawer).findByText('не оплачено')).toBeInTheDocument()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Отметить оплату' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path.endsWith('/periods/31/paid/'))?.body).toEqual({ paid: true }) })
    await userEvent.click(within(drawer).getByRole('button', { name: 'Заблокировать' }))
    await userEvent.type(within(drawer).getByLabelText(/^Причина/), 'долг')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Заблокировать' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path.endsWith('/block/'))?.body).toEqual({ reason: 'долг' }) })
  })

  it('журнал изменений: кто, когда и что изменено (было → стало)', async () => {
    platformLoggedIn([
      ['GET', /^\/api\/platform\/history\//, { body: page([{ id: 1, kind: 'plan', key: 'start', action: 'update', actor: 'admin@x.kz', created_at: '2026-11-09T07:00:00Z', changes: { price: ['0.00', '500.00'] } }]) }],
    ])
    renderApp('/platform/history')
    expect(await screen.findByText('admin@x.kz')).toBeInTheDocument()
    expect(screen.getByText(': start')).toBeInTheDocument()
    expect(screen.getByText('Дата и время')).toBeInTheDocument()
    expect(screen.getByText('Логин')).toBeInTheDocument()
    expect(screen.getByText('изменение')).toBeInTheDocument()
    expect(screen.getByText(/0\.00 → 500\.00/)).toBeInTheDocument()
  })
  it('подписки: ИИН/БИН в строке, поиск по названию или ИИН/БИН, фильтры по тарифу и статусу', async () => {
    const m = platformLoggedIn([
      ['GET', /^\/api\/platform\/companies\/\?/, { body: page([{ id: 7, name: 'ТОО Альфа', bin: '123456789012', plan: 'start', plan_name: 'Старт', status: 'active', is_free_period: false, ends_at: null }]) }],
      ...base,
    ])
    renderApp('/platform/companies')
    expect(await screen.findByText('123456789012')).toBeInTheDocument()
    expect(screen.queryByRole('tablist', { name: 'Разделы управления' })).not.toBeInTheDocument()  // вкладки переехали в левую панель
    expect(within(screen.getByRole('navigation', { name: 'Центр управления' })).getByRole('link', { name: 'Тарифы' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'ИИН/БИН' })).toBeInTheDocument()
    const search = screen.getByPlaceholderText('Название компании или ИИН/БИН')
    await userEvent.type(search, '1234')
    await userEvent.selectOptions(screen.getByLabelText('Тариф'), 'start')
    await userEvent.selectOptions(screen.getByLabelText('Статус'), 'inactive')
    await waitFor(() => {
      const last = m.calls.filter((c) => c.path.startsWith('/api/platform/companies/')).at(-1)
      expect(last?.path).toMatch(/q=1234/)
      expect(last?.path).toMatch(/plan=start/)
      expect(last?.path).toMatch(/state=inactive/)
    })
  })
  it('дашборд админки: показатели, статусы, тарифы и последние действия', async () => {
    const row = { id: 3, name: 'ТОО Эпсилон', plan_name: 'Старт', status: 'active', ends_at: '2026-12-01T00:00:00Z' }
    platformLoggedIn([
      ['GET', '/api/platform/dashboard/', { body: {
        generated_at: '2026-11-18T08:00:00Z',
        period: { from: '2026-11-01', to: '2026-11-30', granularity: 'day' },
        companies: { total: 5, with_bin: 2, new_period: 1 },
        subscriptions: { total: 5, by_status: { trial: 1, active: 2, grace: 1, readonly: 0, blocked: 1 }, free_period: 2, expiring: [row], expiring_count: 1, problem: [{ ...row, id: 4, name: 'ТОО Дзета', status: 'blocked' }], problem_count: 2 },
        revenue: { currency: 'KZT', mrr: '150000.00', period: '90000.00', by_bucket: Array.from({ length: 30 }, (_, i) => ({ bucket: `2026-11-${String(i + 1).padStart(2, '0')}`, revenue: String(i * 1000), new: i % 3 })) },
        plans: [{ code: 'start', name: 'Старт', status: 'active', subscriptions: 3, price: '0.00', currency: 'KZT', billing_type: 'monthly' }],
        users: { total: 12, platform: 1, memberships: 10, per_company_avg: 2 },
        activity: { logins_7d: 4, changes_7d: 2, recent: [{ id: 1, kind: 'plan', key: 'start', action: 'update', actor: 'owner@x.kz', created_at: '2026-11-17T10:00:00Z' }] },
      } }],
      ...base,
    ])
    renderApp('/platform/dashboard')
    const kpi = await screen.findByRole('region', { name: 'Ключевые показатели' })
    expect(within(kpi).getByText('Компаний')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Выбрать период/ })).toBeInTheDocument()  // тот же выбор периода, что на дашборде основного сайта
    expect(screen.getByRole('list', { name: 'Выручка и новые компании за период' }).children).toHaveLength(30)
    expect(within(kpi).getByRole('link', { name: /Действующих подписок/ })).toHaveAttribute('href', '/platform/companies?state=active')
    expect(within(kpi).getByRole('link', { name: /Требуют внимания/ })).toHaveAttribute('href', '/platform/companies?state=inactive')
    expect(within(kpi).getByText(/90\s000,00/)).toBeInTheDocument()
    expect(screen.getByText('ТОО Эпсилон')).toBeInTheDocument()
    expect(screen.getByText('ТОО Дзета')).toBeInTheDocument()
    expect(screen.getByText('Подписки по тарифам')).toBeInTheDocument()
    expect(screen.getByText(/Входов за 7 дней/)).toBeInTheDocument()
  })
  it('нажатие на «Logistix · Центр управления платформой» ведёт на главную с дашбордом', async () => {
    platformLoggedIn([...base, ['GET', /^\/api\/platform\/companies\//, { body: page([]) }]])
    const { router } = renderApp('/platform/companies')
    await userEvent.click((await screen.findAllByRole('link', { name: /Logistix/ }))[0]!)
    await waitFor(() => { expect(router.state.location.pathname).toBe('/platform/dashboard') })
  })

  it('Telegram-бот платформы: токен вводится и отправляется, обратно не показывается', async () => {
    const m = platformLoggedIn([
      ...base,
      ['GET', '/api/platform/telegram/', { body: { configured: false, bot_username: '', webhook_ok: false, last_error: '' } }],
      ['PUT', '/api/platform/telegram/', { body: { configured: true, bot_username: 'logistix_bot', webhook_ok: true, last_error: '' } }],
    ])
    renderApp('/platform/telegram')
    expect(await screen.findByText('Не подключён')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Токен бота'), '123456:ABC')
    await userEvent.click(screen.getByRole('button', { name: 'Подключить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PUT')?.body).toEqual({ token: '123456:ABC' }) })
    expect(await screen.findByText('Бот подключён.')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('123456:ABC')).not.toBeInTheDocument()
  })
})
