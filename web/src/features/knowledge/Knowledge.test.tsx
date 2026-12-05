import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

const ROW = {
  id: 1, title: 'Как оформить заказ', category: 'Заказы', excerpt: 'Выберите клиента и маршрут', author_name: 'Админ', updated_by_name: 'Админ',
  created_at: '2026-11-20T08:00:00Z', updated_at: '2026-11-21T08:00:00Z',
}
const ROW2 = { ...ROW, id: 2, title: 'Выставление счёта', category: 'Финансы', excerpt: 'Счёт выставляется по заказу' }
const ARTICLE = { ...ROW, body: 'Шаг 1. Выберите клиента.\n\nШаг 2. Укажите маршрут.' }
const base: MockRoutes = [
  ['GET', /^\/api\/knowledge\/articles\/\?/, { body: page([ROW, ROW2]) }],
  ['GET', '/api/knowledge/articles/categories/', { body: [{ name: 'Заказы', count: 1 }, { name: 'Финансы', count: 1 }] }],
  ['GET', '/api/knowledge/articles/1/', { body: ARTICLE }],
]

describe('База знаний', () => {
  it('список статей с категориями; открытие показывает текст', async () => {
    loggedIn(base)
    renderApp('/knowledge')
    expect(await screen.findByRole('heading', { name: 'База знаний' })).toBeInTheDocument()
    expect(await screen.findByText('Выставление счёта')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Финансы · 1/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Как оформить заказ/ }))
    const drawer = await screen.findByRole('dialog')
    expect(await within(drawer).findByText(/Шаг 2\. Укажите маршрут\./)).toBeInTheDocument()
  })

  it('поиск и категория уходят в запрос', async () => {
    const m = loggedIn(base)
    renderApp('/knowledge')
    await screen.findByText('Выставление счёта')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Поиск по базе знаний' }), 'счёт')
    await waitFor(() => { expect(m.calls.some((c) => c.path.includes('q=%D1%81%D1%87%D1%91%D1%82'))).toBe(true) })
    await userEvent.click(screen.getByRole('button', { name: /Финансы · 1/ }))
    await waitFor(() => { expect(m.calls.some((c) => c.path.includes('category=%D0%A4%D0%B8%D0%BD%D0%B0%D0%BD%D1%81%D1%8B'))).toBe(true) })
  })

  it('новая статья: заголовок обязателен, POST с категорией и текстом', async () => {
    const m = loggedIn([...base, ['POST', '/api/knowledge/articles/', { status: 201, body: { ...ARTICLE, id: 3, title: 'Новая' } }], ['GET', '/api/knowledge/articles/3/', { body: { ...ARTICLE, id: 3, title: 'Новая' } }]])
    renderApp('/knowledge')
    await userEvent.click(await screen.findByRole('button', { name: 'Новая статья' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    expect(await within(dialog).findByText('Обязательное поле')).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
    await userEvent.type(within(dialog).getByLabelText(/^Заголовок/), ' Новая ')
    await userEvent.type(within(dialog).getByLabelText(/^Категория/), 'Заказы')
    await userEvent.type(within(dialog).getByLabelText('Текст'), 'Текст статьи')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({ title: 'Новая', category: 'Заказы', body: 'Текст статьи' }) })
  })

  it('удаление статьи с подтверждением', async () => {
    const m = loggedIn([...base, ['DELETE', '/api/knowledge/articles/1/', { status: 204 }]])
    renderApp('/knowledge?a=1')
    await userEvent.click(await screen.findByRole('button', { name: 'Удалить статью Как оформить заказ' }))
    const confirm = await screen.findByRole('alertdialog')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE' && c.path === '/api/knowledge/articles/1/')).toBe(true) })
  })

  it('только просмотр: кнопки записи отключены', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => !['knowledge.create', 'knowledge.update', 'knowledge.delete'].includes(p)) } })
    renderApp('/knowledge?a=1')
    expect(await screen.findByRole('button', { name: 'Новая статья' })).toBeDisabled()
    expect(await screen.findByRole('button', { name: 'Изменить' })).toBeDisabled()
  })

  it('пустая база знаний объясняет, зачем она', async () => {
    loggedIn([['GET', /^\/api\/knowledge\/articles\/\?/, { body: page([]) }], ['GET', '/api/knowledge/articles/categories/', { body: [] }]])
    renderApp('/knowledge')
    expect(await screen.findByText('Статей пока нет')).toBeInTheDocument()
    const empty = screen.getByText('Статей пока нет').parentElement as HTMLElement
    expect(within(empty).getByRole('button', { name: 'Новая статья' })).toBeInTheDocument()
  })

  it('без knowledge.view раздела нет', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'knowledge.view') } })
    renderApp('/knowledge')
    await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(screen.queryByRole('heading', { name: 'База знаний' })).not.toBeInTheDocument()
  })
})
