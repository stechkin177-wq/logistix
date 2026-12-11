import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

const SENT = {
  id: 1, to: ['a@client.kz'], cc: [], bcc: [], body_html: '', account: null, from_email: null, carrier: null, carrier_name: null, subject: 'Счёт по заказу', body: '', state: 'sent', error: '', sent_at: '2026-11-13T10:00:00Z', attempts: 1,
  order: null, order_number: null, trip: null, trip_number: null, client: null, client_name: null, created_by_name: 'Мария', created_at: '2026-11-13T10:00:00Z', attachments: [],
}
const STATUS = {
  configured: true, from_email: 'o@c.kz',
  accounts: [
    { id: 1, name: 'Основной', from_email: 'o@c.kz', from_name: 'Логистика', is_default: true, signature: 'Иван\nМенеджер' },
    { id: 2, name: 'Бухгалтерия', from_email: 'buh@c.kz', from_name: '', is_default: false, signature: '' },
  ],
}
const FAILED = { ...SENT, id: 2, subject: 'Не ушло', state: 'failed', error: 'SMTPAuthenticationError: bad credentials', sent_at: null }

describe('Почта', () => {
  it('список писем: статусы, ошибка не в списке, открытие письма и повторная отправка', async () => {
    const m = loggedIn([
      ['GET', '/api/mail/status/', { body: STATUS }],
      ['GET', /^\/api\/mail\/messages\//, { body: page([SENT, FAILED]) }],
      ['POST', '/api/mail/messages/2/send/', { body: { ...FAILED, state: 'sent', error: '' } }],
    ])
    renderApp('/mail')
    expect(await screen.findByText('Счёт по заказу')).toBeInTheDocument()
    expect(screen.queryByText('SMTPAuthenticationError: bad credentials')).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('Счёт по заказу'))
    expect(await screen.findByRole('dialog', { name: 'Счёт по заказу' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.getAllByText('Отправлено').length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Отправить повторно: Не ушло' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/mail/messages/2/send/')).toBe(true) })
  })

  it('новое письмо: получатели разбираются по запятой и уходят с send=true', async () => {
    const m = loggedIn([
      ['GET', '/api/mail/status/', { body: STATUS }],
      ['GET', /^\/api\/mail\/messages\//, { body: page([]) }],
      ['GET', '/api/mail/templates/', { body: [] }],
      ['POST', '/api/mail/messages/', { status: 201, body: SENT }],
    ])
    renderApp('/mail')
    await userEvent.click(await screen.findByRole('button', { name: 'Написать письмо' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/Кому/), 'a@b.kz, c@d.kz')
    await userEvent.type(within(dialog).getByLabelText(/Тема/), 'Привет')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Отправить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/mail/messages/')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ to: ['a@b.kz', 'c@d.kz'], subject: 'Привет', send: true })
  })

  it('ящик не настроен: кнопка отключена, видно предупреждение', async () => {
    loggedIn([
      ['GET', '/api/mail/status/', { body: { configured: false, from_email: '', accounts: [] } }],
      ['GET', /^\/api\/mail\/messages\//, { body: page([]) }],
    ])
    renderApp('/mail')
    expect(await screen.findByText(/Почта не настроена/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Написать письмо' })).toBeDisabled()
    expect(await screen.findByRole('link', { name: 'Настроить почту' })).toHaveAttribute('href', '/settings/mail')
  })

  it('новое письмо: выбор «От кого», скрытая копия и подпись выбранного ящика', async () => {
    const m = loggedIn([
      ['GET', '/api/mail/status/', { body: STATUS }],
      ['GET', /^\/api\/mail\/messages\//, { body: page([]) }],
      ['GET', '/api/mail/templates/', { body: [] }],
      ['POST', '/api/mail/messages/', { status: 201, body: SENT }],
    ])
    renderApp('/mail')
    await userEvent.click(await screen.findByRole('button', { name: 'Написать письмо' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('textbox', { name: 'Текст письма' })).toHaveTextContent('Иван')
    expect(within(dialog).getByLabelText('От кого')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Копии' }))
    await userEvent.type(within(dialog).getByLabelText('Скрытая копия'), 'boss@c.kz')
    await userEvent.type(within(dialog).getByLabelText(/Кому/), 'a@b.kz')
    await userEvent.type(within(dialog).getByLabelText(/Тема/), 'Тема')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Отправить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path === '/api/mail/messages/')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ to: ['a@b.kz'], bcc: ['boss@c.kz'], account: 1, send: true })
  })

  it('настройки: список ящиков, пароль не показывается, сохранение PATCH', async () => {
    const acc = { id: 5, name: 'Основной', send_only: true, host: 'smtp.c.kz', port: 587, security: 'starttls', username: 'u', has_password: true, from_email: 'o@c.kz', from_name: '', is_active: true, is_default: true, signature: '', owner: null, owner_name: '' }
    const m = loggedIn([
      ['GET', '/api/mail/accounts/', { body: [acc] }],
      ['GET', '/api/mail/templates/', { body: [{ id: 1, name: 'Счёт', subject: 'Заказ', body: '' }] }],
      ['PATCH', '/api/mail/accounts/5/', { body: acc }],
    ])
    renderApp('/settings/mail')
    expect(await screen.findByText('Основной')).toBeInTheDocument()
    expect(screen.getByText('По умолчанию')).toBeInTheDocument()
    expect(screen.getByText('Счёт')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Изменить ящик Основной' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByDisplayValue('smtp.c.kz')).toBeInTheDocument()
    expect(within(dialog).getByText(/Пароль сохранён/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText<HTMLInputElement>('Пароль').value).toBe('')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PATCH' && c.path === '/api/mail/accounts/5/')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'PATCH')!.body).toMatchObject({ host: 'smtp.c.kz', password: '', is_default: true })
  })

  it('настройки: ящик привязывается к сотруднику (поле owner в PATCH)', async () => {
    const acc = { id: 6, name: 'Бухгалтерия', send_only: true, host: 'smtp.c.kz', port: 587, security: 'starttls', username: 'u', has_password: true, from_email: 'buh@c.kz', from_name: '', is_active: true, is_default: false, signature: '', owner: 9, owner_name: 'Мария' }
    const m = loggedIn([
      ['GET', '/api/mail/accounts/', { body: [acc] }],
      ['GET', '/api/mail/templates/', { body: [] }],
      ['GET', '/api/users/', { body: [{ id: 1, user_id: 9, full_name: 'Мария', email: 'm@c.kz', phone: null, is_active: true }, { id: 2, user_id: 4, full_name: 'Нурлан', email: 'n@c.kz', phone: null, is_active: true }] }],
      ['PATCH', '/api/mail/accounts/6/', { body: acc }],
    ])
    renderApp('/settings/mail')
    expect(await screen.findByText('Бухгалтерия')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Изменить ящик Бухгалтерия' }))
    const dialog = await screen.findByRole('dialog')
    const owner = await within(dialog).findByLabelText('Сотрудник')
    await waitFor(() => { expect(within(dialog).getByRole('option', { name: 'Нурлан' })).toBeInTheDocument() })
    await userEvent.selectOptions(owner, 'Нурлан')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PATCH' && c.path === '/api/mail/accounts/6/')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'PATCH')!.body).toMatchObject({ owner: 4 })
  })

  it('настройки: у сотрудника уже есть ящик - ошибка, сохранить нельзя', async () => {
    const base = { send_only: true, host: 'smtp.c.kz', port: 587, security: 'starttls', username: 'u', has_password: true, from_name: '', is_active: true, is_default: false, signature: '' }
    const taken = { ...base, id: 6, name: 'Бухгалтерия', from_email: 'buh@c.kz', owner: 9, owner_name: 'Мария' }
    const other = { ...base, id: 7, name: 'Склад', from_email: 'sklad@c.kz', owner: null, owner_name: '' }
    const m = loggedIn([
      ['GET', '/api/mail/accounts/', { body: [taken, other] }],
      ['GET', '/api/mail/templates/', { body: [] }],
      ['GET', '/api/users/', { body: [{ id: 1, user_id: 9, full_name: 'Мария', email: 'm@c.kz', phone: null, is_active: true }] }],
    ])
    renderApp('/settings/mail')
    expect(await screen.findByText('Склад')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Изменить ящик Склад' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(within(dialog).getByRole('option', { name: 'Мария' })).toBeInTheDocument() })
    await userEvent.selectOptions(await within(dialog).findByLabelText('Сотрудник'), 'Мария')
    expect(within(dialog).getByText(/уже есть почтовый ящик/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Сохранить' })).toBeDisabled()
    expect(m.calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('без mail.view раздел недоступен', async () => {
    loggedIn([['GET', /^\/api\/mail\/messages\//, { body: page([]) }]], { session: { permissions: ALL_PERMISSIONS.filter((p) => !p.startsWith('mail.')) } })
    renderApp('/mail')
    await screen.findByRole('navigation', { name: 'Основное меню' })
    expect(screen.queryByRole('heading', { name: 'Почта' })).not.toBeInTheDocument()
  })
})
