import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const CLIENT = {
  id: 7, name: 'ТОО Ромашка', bin_iin: '123456789012', type: null, type_name: 'Юридическое лицо', status: 'active',
  credit_limit: '1000.00', orders_count: 2, notes: '', address: '', bank: '', iban: '',
  contacts: [{ id: 5, name: 'Иван', position: '', phone: '', email: '' }], contacts_count: 1, addresses_count: 0, work_allowed: true, accounts: [], managers: [], managers_info: [], created_at: '2026-10-01T05:00:00Z',
}
const CARRIER = { ...CLIENT, id: 3, name: 'ИП Быстров', rating: '4.5', credit_limit: undefined, orders_count: undefined, geography: [], permits: [] }
const empty = { count: 0, next: null, previous: null, results: [] }

describe('Карточка клиента: адреса', () => {
  it('вкладка «Адреса»: список адресов клиента и добавление POST-ом', async () => {
    const m = loggedIn([
      ['GET', '/api/clients/7/', { body: CLIENT }],
      ['GET', /^\/api\/addresses\/\?client=7/, { body: [{ id: 1, kind: 'load', place: 'Склад 5', country: null, country_name: null, city: 'Алматы', street: 'Абая 1', postal_code: '', lat: null, lng: null, contact: '', note: '' }] }],
      ['POST', '/api/addresses/', { status: 201, body: { id: 2 } }],
      ['GET', /^\/api\/handbooks\/\?code=/, { body: { code: 'country', name: 'x', group: 'g', values: [] } }],
    ])
    renderApp('/clients/7?tab=addresses')
    expect(await screen.findByText(/Абая 1/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Добавить адрес' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/Город/), 'Астана')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/addresses/')?.body).toMatchObject({ client: 7, kind: 'load', city: 'Астана' }) })
  })
})

describe('Карточка клиента', () => {
  it('шапка: статус, итоги «Заказов N» ссылкой, «Новый заказ» с клиентом, вкладки со счётчиками; вкладки «Заказы» нет', async () => {
    loggedIn([
      ['GET', '/api/clients/7/', { body: CLIENT }],
      ['GET', /^\/api\/handbooks\/\?code=client_type/, { body: { code: 'client_type', name: 'x', group: 'g', values: [] } }],
    ])
    renderApp('/clients/7')
    expect(await screen.findByRole('heading', { name: 'ТОО Ромашка' })).toBeInTheDocument()
    const main = document.body
    expect(within(main).getByRole('tab', { name: /Контакты\s*1/ })).toBeInTheDocument()
    expect(within(main).queryByRole('tab', { name: /Заказы/ })).not.toBeInTheDocument()
    expect(within(main).getByRole('link', { name: '2' })).toHaveAttribute('href', '/orders?client=7')
    expect(within(main).getByRole('link', { name: 'Новый заказ' }).getAttribute('href')).toMatch(/^\/orders\?new=1&for=7&forName=/)
    expect(within(main).getByText('Активен')).toBeInTheDocument()
  })

  it('архив: значок отправляет клиента в архив PATCH-ом статуса и показывает уведомление', async () => {
    const m = loggedIn([
      ['GET', '/api/clients/7/', { body: CLIENT }],
      ['PATCH', '/api/clients/7/', { body: { ...CLIENT, status: 'inactive' } }],
      ['GET', /^\/api\/handbooks\/\?code=client_type/, { body: { code: 'client_type', name: 'x', group: 'g', values: [] } }],
    ])
    renderApp('/clients/7')
    await userEvent.click(await screen.findByRole('button', { name: 'Отправить в архив' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH' && c.path === '/api/clients/7/')?.body).toEqual({ status: 'inactive' }) })
    expect(await screen.findByText('Клиент отправлен в архив')).toBeInTheDocument()
  })

  it('клиент в архиве: бейдж «В архиве» и значок восстановления', async () => {
    loggedIn([
      ['GET', '/api/clients/7/', { body: { ...CLIENT, status: 'inactive' } }],
      ['GET', /^\/api\/handbooks\/\?code=client_type/, { body: { code: 'client_type', name: 'x', group: 'g', values: [] } }],
    ])
    renderApp('/clients/7')
    expect(await screen.findByText('В архиве')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Восстановить из архива' })).toBeInTheDocument()
  })

  it('несуществующий клиент - пустое состояние со ссылкой на список', async () => {
    loggedIn([['GET', '/api/clients/99/', { status: 404, body: { detail: 'Не найдено.' } }]])
    renderApp('/clients/99')
    expect(await screen.findByText('Клиент не найден')).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Клиенты' })).toHaveAttribute('href', '/clients')
  })

  it('удаление из карточки: подтверждение, DELETE и возврат к списку', async () => {
    const m = loggedIn([
      ['GET', '/api/clients/7/', { body: CLIENT }],
      ['DELETE', '/api/clients/7/', { status: 204 }],
      ['GET', /^\/api\/clients\/\?/, { body: page([]) }],
      ['GET', /^\/api\/handbooks\/\?code=client_type/, { body: { code: 'client_type', name: 'x', group: 'g', values: [] } }],
    ])
    const { router } = renderApp('/clients/7')
    await userEvent.click(await screen.findByRole('button', { name: 'Удалить' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE' && c.path === '/api/clients/7/')).toBe(true) })
    await waitFor(() => { expect(router.state.location.pathname).toBe('/clients') })
  })
})

describe('Карточка перевозчика', () => {
  it('шапка перевозчика: ссылка «Рейсы» ведёт в рейсы перевозчика', async () => {
    loggedIn([
      ['GET', '/api/carriers/3/', { body: CARRIER }],
      ['GET', /^\/api\/handbooks\/\?code=carrier_type/, { body: { code: 'carrier_type', name: 'x', group: 'g', values: [] } }],
    ])
    renderApp('/carriers/3')
    await screen.findByRole('heading', { name: 'ИП Быстров' })
    expect(screen.getAllByRole('link', { name: 'Рейсы' }).some((a) => a.getAttribute('href') === '/trips?carrier=3')).toBe(true)
  })

  it('вкладка «История» без права company.view объясняет, почему пусто', async () => {
    loggedIn(
      [
        ['GET', '/api/carriers/3/', { body: CARRIER }],
        ['GET', /^\/api\/handbooks\/\?code=carrier_type/, { body: { code: 'carrier_type', name: 'x', group: 'g', values: [] } }],
        ['GET', /^\/api\/audit\//, { body: empty }],
      ],
      { session: { permissions: ['carriers.view', 'carriers.update'] } },
    )
    renderApp('/carriers/3?tab=history')
    expect(await screen.findByText('История недоступна')).toBeInTheDocument()
  })
})
