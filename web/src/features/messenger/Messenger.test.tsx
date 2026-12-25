import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

const DIRECT = {
  id: 7, kind: 'direct', title: 'Айгуль Сериккызы', unread: 2, last_message_at: '2026-11-26T09:00:00Z',
  members: [{ id: 1, name: 'Админ', phone: '', is_admin: false }, { id: 2, name: 'Айгуль Сериккызы', phone: '+77011112233', is_admin: false }],
  icon: '', is_admin: false, left: false, starred: false, archived: false, mentions: 0, readers: [],
  last_message: { text: 'Заявку подтвердили', author_name: 'Айгуль Сериккызы', created_at: '2026-11-26T09:00:00Z', mine: false, removed: false },
}
const GROUP = {
  id: 8, kind: 'group', title: 'Диспетчерская', unread: 0, last_message_at: '2026-11-25T09:00:00Z',
  members: [{ id: 1, name: 'Админ', phone: '', is_admin: true }, { id: 2, name: 'Айгуль Сериккызы', phone: '+77011112233', is_admin: false }, { id: 3, name: 'Данияр Абенов', phone: '', is_admin: false }],
  icon: '', is_admin: true, left: false, starred: false, archived: false, mentions: 0, readers: [],
  last_message: { text: 'Тогда простой не выставляем', author_name: 'Данияр Абенов', created_at: '2026-11-25T09:00:00Z', mine: false, removed: false },
}
const FULL = { updated_at: '2026-11-26T09:00:00Z', edited_at: null, removed: false, reply_to: null, mentions: [], reactions: [], pinned_at: null, forwarded_from_name: '', thread_root: null, thread_count: 0, thread_has_new: false }
const MESSAGES = {
  results: [
    { id: 1, text: 'Привет', author: 2, author_name: 'Айгуль Сериккызы', created_at: '2026-11-26T08:00:00Z', mine: false, ...FULL },
    { id: 2, text: 'Заявку подтвердили', author: 2, author_name: 'Айгуль Сериккызы', created_at: '2026-11-26T09:00:00Z', mine: false, ...FULL },
  ],
  has_more: false, has_newer: false, last_read_id: 0,
}
const USERS = [{ id: 2, name: 'Айгуль Сериккызы', phone: '+77011112233' }, { id: 3, name: 'Данияр Абенов', phone: '+77012223344' }, { id: 4, name: 'Жанна Ким', phone: '+77013334455' }]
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
      ['POST', '/api/messenger/conversations/7/messages/', { status: 201, body: { id: 3, text: 'Хорошо', author: 1, author_name: 'Админ', created_at: '2026-11-26T10:00:00Z', mine: true, ...FULL } }],
    ], ON)
    renderApp('/messenger?c=7')
    const box = await screen.findByLabelText('Сообщение')
    expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled()
    await userEvent.type(box, '  Хорошо  ')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path.endsWith('/messages/'))?.body).toMatchObject({ text: 'Хорошо' }) })
    expect(await screen.findAllByText('Хорошо')).not.toHaveLength(0)
    await waitFor(() => { expect(box).toHaveValue('') })
  })

  it('поиск в разговоре: запрос по одному разговору', async () => {
    const m = loggedIn(base, ON)
    renderApp('/messenger?c=7')
    await screen.findByText('Привет')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Искать в разговоре' }), 'заявк')
    await waitFor(() => { expect(m.calls.some((c) => c.path.startsWith('/api/messenger/search/') && c.path.includes('conversation=7') && c.path.includes('q=%D0%B7%D0%B0%D1%8F%D0%B2%D0%BA'))).toBe(true) }, { timeout: 3000 })
  })

  it('новый личный разговор: выбор сотрудника открывает разговор', async () => {
    const m = loggedIn([...base, ['POST', '/api/messenger/conversations/', { status: 201, body: { ...DIRECT, id: 9, title: 'Жанна Ким', unread: 0 } }]], ON)
    renderApp('/messenger')
    await userEvent.click(await screen.findByRole('button', { name: 'Новый разговор' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('+7 701 333 44 55')).toBeInTheDocument()
    await userEvent.click(await within(dialog).findByRole('button', { name: /Жанна Ким/ }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/messenger/conversations/')?.body).toEqual({ kind: 'direct', user: 4 }) })
  })

  it('новая группа: название и участники', async () => {
    const m = loggedIn([...base, ['POST', '/api/messenger/conversations/', { status: 201, body: { ...GROUP, id: 10, title: 'Рейс 12' } }]], ON)
    renderApp('/messenger')
    await userEvent.click(await screen.findByRole('button', { name: 'Новый разговор' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Группа' }))
    const create = within(dialog).getByRole('button', { name: /Создать группу/ })
    expect(create).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText(/Название группы/), 'Рейс 12')
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /Данияр Абенов/ }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Жанна Ким/ }))
    await userEvent.click(create)
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/messenger/conversations/')?.body).toMatchObject({ kind: 'group', title: 'Рейс 12', users: [3, 4] }) })
  })

  it('телефон под именем в списке; поиск находит по номеру', async () => {
    loggedIn(base, ON)
    renderApp('/messenger')
    const list = await screen.findByRole('complementary', { name: 'Разговоры' })
    expect(await within(list).findByText('+7 701 111 22 33')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Поиск по разговорам' }), '7011112233')
    expect(within(list).getByText('Айгуль Сериккызы')).toBeInTheDocument()
    expect(within(list).queryByText('Диспетчерская')).not.toBeInTheDocument()
  })

  it('в шапке группы: число участников и настройки открывают окно группы', async () => {
    loggedIn([...base, ['GET', /^\/api\/messenger\/conversations\/8\/messages\//, { body: MESSAGES }], ['POST', '/api/messenger/conversations/8/read/', { status: 204 }]], ON)
    renderApp('/messenger?c=8')
    await userEvent.click(await screen.findByRole('button', { name: /3 участника · настройки/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Выйти из группы')).toBeInTheDocument()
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

  it('звёздочка поднимает разговор наверх, архив убирает его под строку «Архив»', async () => {
    const rows = [{ ...DIRECT }, { ...GROUP }]
    const flags = (row: typeof rows[number]) => (call: { body?: unknown }) => { Object.assign(row, call.body); return { body: row } }
    const m = loggedIn([
      ['GET', '/api/messenger/conversations/', () => ({ body: rows.map((r) => ({ ...r })) })],
      ['POST', '/api/messenger/conversations/8/flags/', flags(rows[1]!)],
      ['POST', '/api/messenger/conversations/7/flags/', flags(rows[0]!)],
      ...base,
    ], ON)
    renderApp('/messenger')
    const list = await screen.findByRole('complementary', { name: 'Разговоры' })
    const titles = () => within(list).queryAllByText(/^(Айгуль Сериккызы|Диспетчерская)$/).map((x) => x.textContent)
    await waitFor(() => { expect(titles()).toEqual(['Айгуль Сериккызы', 'Диспетчерская']) })
    await userEvent.click(within(list).getAllByRole('button', { name: 'В избранное' })[1]!)
    await waitFor(() => { expect(titles()).toEqual(['Диспетчерская', 'Айгуль Сериккызы']) })
    await userEvent.click(within(list).getAllByRole('button', { name: 'В архив' })[1]!)
    await waitFor(() => { expect(titles()).toEqual(['Диспетчерская']) })
    expect(m.calls.find((c) => c.path.endsWith('/7/flags/'))?.body).toEqual({ archived: true })
    await userEvent.click(within(list).getByRole('button', { name: 'Открыть архив' }))
    expect(titles()).toEqual(['Айгуль Сериккызы'])
  })
})
