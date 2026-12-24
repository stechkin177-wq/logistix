import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loggedIn, type MockRoutes } from '../../../test/harness'
import { ALL_PERMISSIONS } from '../../../test/permissions'
import { renderApp } from '../../../test/renderApp'

const extra = { position: null, position_name: null, contact_phone: '', orders_scope: 'all', default_legal_entity: null, last_login: null, is_me: false }
const users = [
  { id: 1, user_id: 1, full_name: 'Админ Админов', email: 'a@x.kz', phone: null, role: 1, role_name: 'Администратор', department: null, departments: [], ...extra, is_active: true },
  { id: 2, user_id: 2, full_name: 'Мария', email: 'm@x.kz', phone: null, role: 2, role_name: 'Менеджер', department: 4, departments: [4], ...extra, is_active: true },
]
const base: MockRoutes = [
  ['GET', '/api/users/', { body: users }],
  ['GET', '/api/roles/', { body: [{ id: 1, name: 'Администратор', is_system: true, permissions: [] }, { id: 2, name: 'Менеджер', is_system: true, permissions: [] }] }],
  ['GET', '/api/departments/', { body: [{ id: 4, name: 'Продажи' }] }],
]

afterEach(() => {
  vi.unstubAllGlobals()
})

const fillNew = async (login: string, invite = false) => {
  await userEvent.click(await screen.findByRole('button', { name: 'Новый сотрудник' }))
  const dialog = await screen.findByRole('dialog')
  // по умолчанию включено приглашение по ссылке; для сценариев с паролем его выключаем
  if (!invite) await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Отправить приглашение со ссылкой' }))
  await userEvent.type(within(dialog).getByLabelText(/^Телефон для входа/), login)
  await within(dialog).findByRole('option', { name: 'Менеджер' })
  await userEvent.selectOptions(within(dialog).getByLabelText(/^Роль/), '2')
  return dialog
}

describe('Сотрудники', () => {
  it('список с ролью и отделом', async () => {
    loggedIn(base)
    renderApp('/settings/users')
    const row = (await screen.findByRole('button', { name: 'Мария' })).closest('tr')!
    expect(within(row).getByText('Менеджер')).toBeInTheDocument()
    expect(within(row).getByText('Продажи')).toBeInTheDocument()
  })

  it('создание нового пользователя отправляет пароль и имя', async () => {
    const m = loggedIn([['POST', '/api/users/', { status: 201, body: { id: 3, user_id: 3, email: 'n@x.kz', full_name: 'Новый', role: 2, is_active: true } }], ...base])
    renderApp('/settings/users')
    const dialog = await fillNew('7001112233')
    await userEvent.type(within(dialog).getByLabelText('Имя'), 'Новый')
    await userEvent.type(within(dialog).getByLabelText(/^Пароль/), 'S3cret-pass!')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ login: '+7 (700) 111-22-33', full_name: 'Новый', role: 2, departments: [], password: 'S3cret-pass!' }) })
    expect(await screen.findByText('Сотрудник создан')).toBeInTheDocument()
  })

  it('приглашение: пароль не отправляется, показывается ссылка для сотрудника', async () => {
    const m = loggedIn([['POST', '/api/users/', { status: 201, body: { id: 3, user_id: 3, email: 'n@x.kz', full_name: 'Новый', role: 2, is_active: true, invite_pending: true, invite: { uid: 'Mw', token: 'abc-123', expires_in_hours: 2 } } }], ...base])
    renderApp('/settings/users')
    const dialog = await fillNew('7001112233', true)
    expect(within(dialog).queryByLabelText(/^Пароль/)).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ login: '+7 (700) 111-22-33', role: 2, invite: true }) })
    expect(m.calls.find((c) => c.method === 'POST')?.body).not.toHaveProperty('password')
    const link = await screen.findByLabelText('Ссылка')
    expect(link).toHaveValue(`${window.location.origin}/setup-password?uid=Mw&token=abc-123`)
  })

  it('присоединение существующего: отправляется его действующий пароль, ответ без профиля даёт «добавлен»', async () => {
    const m = loggedIn([['POST', '/api/users/', { status: 201, body: { id: 3, user_id: 9, role: 2, role_name: 'Менеджер', department: null, is_active: true, login: 'old@x.kz' } }], ...base])
    renderApp('/settings/users')
    const dialog = await fillNew('7001112233')
    await userEvent.type(within(dialog).getByLabelText(/^Пароль/), 'their-own-pass')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ login: '+7 (700) 111-22-33', full_name: '', role: 2, departments: [], password: 'their-own-pass' }) })
    expect(await screen.findByText(/Существующий пользователь old@x.kz добавлен в компанию/)).toBeInTheDocument()
  })

  it('пароль показан в обоих сценариях с пояснением; текста «пароль не нужен» нет', async () => {
    loggedIn(base)
    renderApp('/settings/users')
    const dialog = await fillNew('7001112233')
    const field = within(dialog).getByLabelText(/^Пароль/)
    expect(field).toHaveAttribute('type', 'password')
    expect(field).toHaveAttribute('autocomplete', 'new-password')
    expect(within(dialog).getByText(/для нового сотрудника - пароль, который вы задаёте; для уже зарегистрированного - его действующий пароль/i)).toBeInTheDocument()
    expect(within(dialog).queryByText(/пароль не нужен/i)).not.toBeInTheDocument()
  })

  it('без пароля форма не отправляется: ошибка у поля', async () => {
    const m = loggedIn(base)
    renderApp('/settings/users')
    const dialog = await fillNew('7001112233')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    expect(await within(dialog).findByText('Обязательное поле')).toBeInTheDocument()
    expect(m.calls.find((c) => c.method === 'POST')).toBeUndefined()
  })

  it('неверный пароль существующего аккаунта (400 login) показывается у логина', async () => {
    loggedIn([['POST', '/api/users/', { status: 400, body: { login: ['Пользователь уже зарегистрирован; для добавления нужен его действующий пароль'] } }], ...base])
    renderApp('/settings/users')
    const dialog = await fillNew('7001112233')
    await userEvent.type(within(dialog).getByLabelText(/^Пароль/), 'wrong-pass-1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    expect(await within(dialog).findByText(/нужен его действующий пароль/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/^Телефон для входа/)).toHaveAttribute('aria-invalid', 'true')
  })

  it('«для нового пользователя нужен пароль» ложится на поле', async () => {
    loggedIn([['POST', '/api/users/', { status: 400, body: { password: ['Для нового пользователя нужен пароль'] } }], ...base])
    renderApp('/settings/users')
    const dialog = await fillNew('7001112233')
    await userEvent.type(within(dialog).getByLabelText(/^Пароль/), 'x')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    expect(await within(dialog).findByText('Для нового пользователя нужен пароль')).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/^Пароль/)).toHaveAttribute('aria-invalid', 'true')
  })

  it('лимит тарифа (402 limit_exceeded) показывается понятным текстом', async () => {
    loggedIn([['POST', '/api/users/', { status: 402, body: { detail: 'Достигнут лимит тарифа', code: 'limit_exceeded' } }], ...base])
    renderApp('/settings/users')
    const dialog = await fillNew('7001112233')
    await userEvent.type(within(dialog).getByLabelText(/^Пароль/), 'x')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    expect(await within(dialog).findByText(/Достигнут лимит пользователей по тарифу/)).toBeInTheDocument()
  })

  it('правка: PATCH только с изменённым полем; запрет на свою роль показывается', async () => {
    let reply: { status: number; body: unknown } = { status: 200, body: users[1] }
    const m = loggedIn([['PATCH', '/api/users/2/', () => reply], ['PATCH', '/api/users/1/', { status: 403, body: { detail: 'Нельзя менять собственную роль', code: 'permission_denied' } }], ...base])
    renderApp('/settings/users')
    await userEvent.click(await screen.findByRole('button', { name: 'Мария' }))
    let dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Администратор' })
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Сотрудник активен' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH' && c.path === '/api/users/2/')?.body).toEqual({ is_active: false }) })
    reply = { status: 200, body: users[1] }
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument() })
    await userEvent.click(screen.getByRole('button', { name: 'Админ Админов' }))
    dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Менеджер' })
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Роль/), '2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    expect(await within(dialog).findByText('Нельзя менять собственную роль')).toBeInTheDocument()
  })

  it('последний администратор: 400 показывается', async () => {
    loggedIn([['PATCH', '/api/users/2/', { status: 400, body: { detail: 'Нельзя отключить или понизить последнего администратора' } }], ...base])
    renderApp('/settings/users')
    await userEvent.click(await screen.findByRole('button', { name: 'Мария' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Сотрудник активен' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    expect(await within(dialog).findByText('Нельзя отключить или понизить последнего администратора')).toBeInTheDocument()
  })

  it('без users.update имена не кнопки, без users.view - 403, в readonly «Новый сотрудник» отключена', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'users.update') } })
    renderApp('/settings/users')
    expect(await screen.findByText('Мария')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Мария' })).not.toBeInTheDocument()
  })

  it('в readonly создание отключено', async () => {
    loggedIn(base, { session: { subscription: { status: 'readonly', plan_code: 'start', days_left: 0, grace_days_left: null, is_free_period: false } } })
    renderApp('/settings/users')
    expect(await screen.findByRole('button', { name: 'Новый сотрудник' })).toBeDisabled()
  })

  it('без users.view прямой заход (и отделы) даёт 403', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'users.view') } })
    renderApp('/settings/users')
    expect(await screen.findByText('Нет доступа')).toBeInTheDocument()
  })
})

describe('Сотрудники: сеанс, последний вход, запрос мест', () => {
  const rich = [
    { ...users[0], is_me: true, last_login: '2026-10-01T09:00:00Z' },
    { ...users[1], position_name: 'Менеджер по продажам', last_login: null },
  ]
  it('колонки «Последний вход», «Должность», подпись «это вы» и завершение сессии другого', async () => {
    const m = loggedIn([
      ['POST', '/api/users/2/terminate-session/', { body: { detail: 'ok' } }],
      ['GET', '/api/users/', { body: rich }],
      ...base.slice(1),
    ])
    renderApp('/settings/users')
    const meRow = (await screen.findByRole('button', { name: 'Админ Админов' })).closest('tr')!
    expect(within(meRow).getByText('это вы')).toBeInTheDocument()
    expect(within(meRow).queryByRole('button', { name: 'Завершить сессию' })).not.toBeInTheDocument()
    const row = screen.getByRole('button', { name: 'Мария' }).closest('tr')!
    expect(within(row).getByText('не входил')).toBeInTheDocument()
    expect(within(row).getByText('Менеджер по продажам')).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Завершить сессию' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Завершить сессию' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/users/2/terminate-session/')).toBe(true) })
  })

  it('«Запросить доп. пользователей» отправляет количество и комментарий', async () => {
    const m = loggedIn([['POST', '/api/billing/seat-requests/', { status: 201, body: { id: 1 } }], ...base])
    renderApp('/settings/users')
    await userEvent.click(await screen.findByRole('button', { name: 'Запросить доп. пользователей' }))
    const dialog = await screen.findByRole('dialog')
    const count = within(dialog).getByLabelText('Сколько пользователей нужно')
    await userEvent.clear(count)
    await userEvent.type(count, '5')
    await userEvent.type(within(dialog).getByLabelText('Комментарий'), 'Новый отдел продаж')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Отправить запрос' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/billing/seat-requests/')?.body).toEqual({ seats: 5, comment: 'Новый отдел продаж' }) })
  })

  it('карточка: должность, телефон, видимость заказов уходят в PATCH; стартовой страницы нет', async () => {
    const m = loggedIn([
      ['GET', /^\/api\/handbooks\/\?code=employee_position/, { body: { code: 'employee_position', name: 'Должности', group: 'x', values: [{ id: 9, handbook: 'employee_position', name: 'Менеджер по продажам', code: '', order: 1, is_initial: false, is_final: false, is_active: true, is_system: false }] } }],
      ['PATCH', '/api/users/2/', { body: rich[1] }],
      ['GET', '/api/users/', { body: rich }],
      ...base.slice(1),
    ])
    renderApp('/settings/users')
    await userEvent.click(await screen.findByRole('button', { name: 'Мария' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Менеджер по продажам' })
    await userEvent.selectOptions(within(dialog).getByLabelText('Должность'), '9')
    await userEvent.type(within(dialog).getByLabelText('Телефон'), '+77011234567')
    await userEvent.selectOptions(within(dialog).getByLabelText('Видимость заказов'), 'departments')
    expect(within(dialog).queryByLabelText('Стартовая страница')).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH' && c.path === '/api/users/2/')?.body).toEqual({ position: 9, contact_phone: '+77011234567', orders_scope: 'departments' }) })
  })
})
