import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const CLIENT = {
  id: 7, name: 'ТОО Ромашка', bin_iin: '123456789012', type: null, type_name: null, status: 'active', credit_limit: '0', orders_count: 0,
  notes: '', address: '', bank: '', iban: '', accounts: [], contacts: [], contacts_count: 2, addresses_count: 1, work_allowed: true,
  managers: [], managers_info: [], created_at: '2026-10-01T05:00:00Z',
}
const CARRIER = {
  ...CLIENT, id: 3, name: 'ИП Быстров', rating: '4.5', work_allowed: false, vehicles_count: 1, geography: [], permits: [],
}
const CONTACT = {
  id: 5, client: 7, carrier: null, name: 'Иван Иванов', position: 'Директор', phone: '+77001112233', email: '', document_name: 'Иванов И. И.',
  comment: '', is_primary: true, is_signer: true, channels: [{ id: 1, kind: 'link', value: 'https://t.me/ivan' }],
}
const VEHICLE = { id: 9, carrier: 3, plate: '123ABC01', vehicle_type: null, vehicle_type_name: '', transport_group: null, transport_group_name: '', capacity_t: '20.00', volume_m3: '82.00', driver_name: 'Пётр', driver_phone: '', note: '' }
const handbook = (code: string): MockRoutes[number] => ['GET', new RegExp(`^/api/handbooks/\\?code=${code}`), { body: { code, name: 'x', group: 'g', values: [] } }]

describe('Карточка контрагента: контакты, транспорт, работа запрещена', () => {
  it('контакты: основной и подписант помечены, ФИО для документов видно; новый контакт уходит POST-ом с каналами', async () => {
    const m = loggedIn([
      ['GET', '/api/clients/7/', { body: CLIENT }],
      ['GET', /^\/api\/contacts\/\?client=7/, { body: [CONTACT] }],
      ['POST', '/api/contacts/', { status: 201, body: { ...CONTACT, id: 6 } }],
      handbook('client_type'),
    ])
    renderApp('/clients/7?tab=contacts')
    expect(await screen.findByText('Иван Иванов')).toBeInTheDocument()
    expect(screen.getByText('основной')).toBeInTheDocument()
    expect(screen.getByText('подписант')).toBeInTheDocument()
    expect(screen.getByText(/Иванов И\. И\./)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Добавить контакт' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^ФИО(?! для)/ }), 'Пётр Петров')
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^Телефон/ }), '+77001112233')
    // дополнительные способы связи добавляются кнопками «+ Ссылка» и т. п.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ссылка' }))
    await userEvent.type(within(dialog).getByLabelText('Ссылка'), 'https://wa.me/1')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Подписант' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Добавить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/contacts/')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'POST')!.body).toMatchObject({
      client: 7, name: 'Пётр Петров', is_signer: true, channels: [{ kind: 'link', value: 'https://wa.me/1' }],
    })
  })

  it('контакт без ФИО не отправляется', async () => {
    const m = loggedIn([['GET', '/api/clients/7/', { body: CLIENT }], ['GET', /^\/api\/contacts\/\?/, { body: [] }], handbook('client_type')])
    renderApp('/clients/7?tab=contacts')
    await userEvent.click(await screen.findByRole('button', { name: 'Добавить контакт' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Добавить' }))
    expect((await within(dialog).findAllByText('Обязательное поле')).length).toBeGreaterThanOrEqual(2) // ФИО и телефон
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('перевозчик: вкладка «Транспорт» со списком ТС и бейдж «не проверен»', async () => {
    loggedIn([
      ['GET', '/api/carriers/3/', { body: CARRIER }],
      ['GET', /^\/api\/carrier-vehicles\/\?carrier=3/, { body: [VEHICLE] }],
      handbook('carrier_type'),
    ])
    renderApp('/carriers/3?tab=vehicles')
    expect(await screen.findByText('123ABC01')).toBeInTheDocument()
    expect(screen.getByText('Пётр')).toBeInTheDocument()
    expect(screen.getByText('Не проверен')).toBeInTheDocument()
  })

  it('клиент с запретом работы: бейдж в шапке карточки', async () => {
    loggedIn([['GET', '/api/clients/7/', { body: { ...CLIENT, work_allowed: false } }], handbook('client_type')])
    renderApp('/clients/7')
    expect(await screen.findByText('Новые заказы запрещены')).toBeInTheDocument()
  })

  it('список клиентов: счётчики контактов и адресов, бейдж запрета', async () => {
    loggedIn([['GET', /^\/api\/clients\/\?/, { body: page([{ ...CLIENT, work_allowed: false }]) }], handbook('client_type')])
    renderApp('/clients')
    expect(await screen.findByText('контактов: 2 · адресов: 1')).toBeInTheDocument()
    expect(screen.getByText('Новые заказы запрещены')).toBeInTheDocument()
  })

  it('список перевозчиков: контактов и ТС', async () => {
    loggedIn([['GET', /^\/api\/carriers\/\?/, { body: page([CARRIER]) }], handbook('carrier_type')])
    renderApp('/carriers')
    expect(await screen.findByText('контактов: 2 · ТС: 1')).toBeInTheDocument()
  })

  it('ТС перевозчика: у компании с автопарком вкладки нет (ТС берутся из автопарка)', async () => {
    loggedIn([['GET', '/api/carriers/3/', { body: CARRIER }], handbook('carrier_type')], { session: { modules: ['logistics', 'forwarding', 'fleet'] } })
    renderApp('/carriers/3?tab=vehicles')
    expect(await screen.findByRole('tab', { name: /Реквизиты/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Транспорт/ })).not.toBeInTheDocument()
  })
})
