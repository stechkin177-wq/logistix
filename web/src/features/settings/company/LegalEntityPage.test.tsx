import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn, type MockRoutes } from '../../../test/harness'
import { ALL_PERMISSIONS } from '../../../test/permissions'
import { renderApp } from '../../../test/renderApp'

const ENTITY = {
  id: 5, name: 'ТОО Логистикс', bin: '987654321098', address: 'пр. Республики, 10', city: 'Астана', phone: '', email: '',
  signer_name: 'Иванов И. И.', signer_position: 'Директор', payment_code: '859', bank: 'Kaspi', iban: 'KZ12722S000012345678',
}
const ACCOUNT = { id: 1, client: null, carrier: null, legal_entity: 5, bank: 'Kaspi', bic: 'CASPKZKA', iban: 'KZ12722S000012345678', kbe: '17', currency: 'KZT', is_default: true, note: '', created_at: '2026-10-01T05:00:00Z' }
const base: MockRoutes = [
  ['GET', '/api/company/legal-entity/', { body: ENTITY }],
  ['GET', /^\/api\/bank-accounts\/\?/, { body: [ACCOUNT] }],
]

const form = async () => (await screen.findByLabelText(/^Название юрлица/)).closest('form')!
const saveButton = async () => within(await form()).getByRole('button', { name: 'Сохранить' })

describe('Реквизиты компании', () => {
  it('показывает реквизиты, подписанта и счета юрлица', async () => {
    const m = loggedIn(base)
    renderApp('/settings/legal-entity')
    expect(await screen.findByDisplayValue('ТОО Логистикс')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Город/)).toHaveValue('Астана')
    expect(screen.getByLabelText(/^ФИО подписанта/)).toHaveValue('Иванов И. И.')
    expect(screen.getByLabelText(/^Должность подписанта/)).toHaveValue('Директор')
    expect(screen.getByLabelText(/^КНП/)).toHaveValue('859')
    expect(await screen.findByText(/CASPKZKA/)).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'GET' && c.path === '/api/bank-accounts/?legal_entity=5')).toBe(true)
  })

  it('сохранение шлёт PATCH со всеми полями (без bank/iban), строки обрезаны', async () => {
    const m = loggedIn([['PATCH', '/api/company/legal-entity/', { body: ENTITY }], ...base])
    renderApp('/settings/legal-entity')
    const phone = await screen.findByLabelText(/^Телефон/)
    await userEvent.type(phone, ' +7 717 200 00 00 ')
    await userEvent.type(screen.getByLabelText(/^Email/), 'office@logistix.kz')
    await userEvent.click(await saveButton())
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PATCH')).toBe(true) })
    expect(m.calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      name: 'ТОО Логистикс', bin: '987654321098', address: 'пр. Республики, 10', city: 'Астана', phone: '+7 717 200 00 00',
      email: 'office@logistix.kz', signer_name: 'Иванов И. И.', signer_position: 'Директор', payment_code: '859',
    })
  })

  it('неверный БИН и КНП ловятся до отправки', async () => {
    const m = loggedIn(base)
    renderApp('/settings/legal-entity')
    const bin = await screen.findByLabelText(/^БИН/)
    await userEvent.clear(bin)
    await userEvent.type(bin, '12345')
    const code = screen.getByLabelText(/^КНП/)
    await userEvent.clear(code)
    await userEvent.type(code, '85')
    await userEvent.click(await saveButton())
    expect(await screen.findByText('БИН - 12 цифр')).toBeInTheDocument()
    expect(screen.getByText('КНП - 3 цифры')).toBeInTheDocument()
    expect(bin).toHaveAttribute('aria-invalid', 'true')
    expect(m.calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('ошибка сервера ложится на поле', async () => {
    loggedIn([['PATCH', '/api/company/legal-entity/', { status: 400, body: { email: ['Введите правильный адрес электронной почты.'] } }], ...base])
    renderApp('/settings/legal-entity')
    const email = await screen.findByLabelText(/^Email/)
    await userEvent.type(email, 'a@b.kz')
    await userEvent.click(await saveButton())
    expect(await screen.findByText('Введите правильный адрес электронной почты.')).toBeInTheDocument()
    expect(email).toHaveAttribute('aria-invalid', 'true')
  })

  it('без company.update поля и кнопки отключены', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'company.update') } })
    renderApp('/settings/legal-entity')
    expect(await screen.findByLabelText(/^Название юрлица/)).toBeDisabled()
    expect(await saveButton()).toBeDisabled()
    expect(await screen.findByRole('button', { name: 'Добавить счёт' })).toBeDisabled()
  })

  it('без company.view прямой заход даёт 403', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'company.view') } })
    renderApp('/settings/legal-entity')
    expect(await screen.findByText('Нет доступа')).toBeInTheDocument()
  })

  it('компания без юрлица: форма пустая, вместо счетов подсказка', async () => {
    loggedIn([['GET', '/api/company/legal-entity/', { body: { ...ENTITY, id: null, name: '', bin: '', city: '', signer_name: '', signer_position: '', payment_code: '', address: '', bank: '', iban: '' } }]])
    renderApp('/settings/legal-entity')
    expect(await screen.findByText(/Юрлицо ещё не создано/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Добавить счёт' })).not.toBeInTheDocument()
  })
})
