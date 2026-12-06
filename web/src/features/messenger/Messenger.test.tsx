import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

const DIRECT = {
  id: 7, kind: 'direct', title: 'Айгуль Сериккызы', unread: 2, last_message_at: '2026-11-26T09:00:00Z',
  members: [{ id: 1, name: 'Админ' }, { id: 2, name: 'Айгуль Сериккызы' }],
  last_message: { text: 'Заявку подтвердили', author_name: 'Айгуль Сериккызы', created_at: '2026-11-26T09:00:00Z', mine: false },
}
const GROUP = {
  id: 8, kind: 'group', title: 'Диспетчерская', unread: 0, last_message_at: '2026-11-25T09:00:00Z',
  members: [{ id: 1, name: 'Админ' }, { id: 2, name: 'Айгуль Сериккызы' }, { id: 3, name: 'Данияр Абенов' }],
  last_message: { text: 'Тогда простой не выставляем', author_name: 'Данияр Абенов', created_at: '2026-11-25T09:00:00Z', mine: false },
}
const MESSAGES = {
  results: [
    { id: 1, text: 'Привет', author: 2, author_name: 'Айгуль Сериккызы', created_at: '2026-11-26T08:00:00Z', mine: false },
    { id: 2, text: 'Заявку подтвердили', author: 2, author_name: 'Айгуль Сериккызы', created_at: '2026-11-26T09:00:00Z', mine: false },
  ],
  has_more: false, last_read_id: 0,
}
const USERS = [{ id: 2, name: 'Айгуль Сериккызы' }, { id: 3, name: 'Данияр Абенов' }, { id: 4, name: 'Жанна Ким' }]
const ON = { session: { modules: ['logistics', 'forwarding', 'finance', 'documents', 'messenger'] } }
const base: MockRoutes = [
  ['GET', '/api/messenger/conversations/', { body: [DIRECT, GROUP] }],
  ['GET', '/api/messenger/unread/', { body: { total: 2, conversations: [DIRECT] } }],
  ['GET', '/api/messenger/users/', { body: USERS }],
  ['GET', /^\/api\/messenger\/conversations\/7\/messages\//, { body: MESSAGES }],
  ['POST', '/api/messenger/conversations/7/read/', { status: 204 }],
]

describe('Мессенджер', () => {
  it('список разговоров с непрочитанными и значок в меню', async () => {
    loggedIn(base, ON)
    renderApp('/messenger')
    expect(await screen.findByRole('heading', { name: 'Мессенджер' })).toBeInTheDocument()
    const list = await screen.findByRole('complementary', { name: 'Разговоры' })
    expect(within(list).getByText('Айгуль Сериккызы')).toBeInTheDocument()
    expect(within(list).getByText('Диспетчерская')).toBeInTheDocument()
    expect(within(list).getByLabelText('Непрочитанных: 2')).toBeInTheDocument()
    expect(await within(screen.getByRole('navigation', { name: 'Основное меню' })).findByLabelText('Непрочитанных: 2')).toBeInTheDocument()
  })

  it('открытый разговор показывает сообщения и отмечается прочитанным', async () => {
    const m = loggedIn(base, ON)
    renderApp('/messenger?c=7')
    expect(await screen.findByText('Привет')).toBeInTheDocument()
    expect(screen.getAllByText('Заявку подтвердили').length).toBeGreaterThan(0)
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/messenger/conversations/7/read/')).toBe(true) })
  })

  it('отправка: текст обрезается, уходит POST, поле очищается', async () => {
    const m = loggedIn([
      ...base,
      ['POST', '/api/messenger/conversations/7/messages/', { status: 201, body: { id: 3, text: 'Хорошо', author: 1, author_name: 'Админ', created_at: '2026-11-26T10:00:00Z', mine: true } }],
    ], ON)
    renderApp('/messenger?c=7')
    const box = await screen.findByLabelText('Сообщение')
    expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled()
    await userEvent.type(box, '  Хорошо  ')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path.endsWith('/messages/'))?.body).toEqual({ text: 'Хорошо' }) })
    expect(await screen.findAllByText('Хорошо')).not.toHaveLength(0)
    await waitFor(() => { expect(box).toHaveValue('') })
  })

  it('поиск в разговоре шлёт запрос с q', async () => {
    const m = loggedIn(base, ON)
    renderApp('/messenger?c=7')
    await screen.findByText('Привет')
    await userEvent.click(screen.getByRole('button', { name: /Искать в разговоре/ }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Искать в разговоре' }), 'заявк{Enter}')
    await waitFor(() => { expect(m.calls.some((c) => c.path.includes('/messages/') && c.path.includes('q=%D0%B7%D0%B0%D1%8F%D0%B2%D0%BA'))).toBe(true) })
  })

  it('новый личный разговор: выбор сотрудника открывает разговор', async () => {
    const m = loggedIn([...base, ['POST', '/api/messenger/conversations/', { status: 201, body: { ...DIRECT, id: 9, title: 'Жанна Ким', unread: 0 } }]], ON)
    renderApp('/messenger')
    await userEvent.click((await screen.findAllByRole('button', { name: 'Новый разговор' }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Жанна Ким' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/messenger/conversations/')?.body).toEqual({ kind: 'direct', user: 4 }) })
  })

  it('новая группа: название и участники', async () => {
    const m = loggedIn([...base, ['POST', '/api/messenger/conversations/', { status: 201, body: { ...GROUP, id: 10, title: 'Рейс 12' } }]], ON)
    renderApp('/messenger')
    await userEvent.click((await screen.findAllByRole('button', { name: 'Новый разговор' }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Группа' }))
    const create = within(dialog).getByRole('button', { name: 'Создать группу' })
    expect(create).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText(/Название группы/), 'Рейс 12')
    await userEvent.click(await within(dialog).findByLabelText('Данияр Абенов'))
    await userEvent.click(within(dialog).getByLabelText('Жанна Ким'))
    await userEvent.click(create)
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/messenger/conversations/')?.body).toEqual({ kind: 'group', title: 'Рейс 12', users: [3, 4] }) })
  })

  it('пустое состояние без разговоров', async () => {
    loggedIn([['GET', '/api/messenger/conversations/', { body: [] }], ['GET', '/api/messenger/unread/', { body: { total: 0, conversations: [] } }]], ON)
    renderApp('/messenger')
    expect(await screen.findByText('Разговоров пока нет')).toBeInTheDocument()
  })

  it('без права messenger.use раздела нет в меню и страница недоступна', async () => {
    loggedIn(base, { session: { ...ON.session, permissions: ALL_PERMISSIONS.filter((p) => p !== 'messenger.use') } })
    renderApp('/messenger')
    const nav = await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(within(nav).queryByRole('link', { name: /Мессенджер/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Мессенджер' })).not.toBeInTheDocument()
  })

  it('при выключенном модуле раздела нет в меню, страница недоступна и опроса нет', async () => {
    const m = loggedIn(base)
    renderApp('/messenger')
    const nav = await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(within(nav).queryByRole('link', { name: /Мессенджер/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Мессенджер' })).not.toBeInTheDocument()
    expect(m.calls.some((c) => c.path.startsWith('/api/messenger/'))).toBe(false)
  })
})
