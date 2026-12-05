import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn, type MockRoutes } from '../../../test/harness'
import { ALL_PERMISSIONS } from '../../../test/permissions'
import { renderApp } from '../../../test/renderApp'

const BLANK = {
  full_name: '', vat_certificate: '', country: '', postal_code: '', fax: '', website: '', mail_country: '', mail_city: '',
  mail_address: '', mail_postal_code: '', mail_phone: '', mail_email: '', signer_genitive: '', inn: '', kpp: '', okpo: '', ogrn: '',
}
const ENTITY = {
  ...BLANK, id: 5, name: 'ТОО Логистикс', bin: '987654321098', address: 'пр. Республики, 10', city: 'Астана', phone: '', email: '',
  signer_name: 'Иванов И. И.', signer_position: 'Директор', payment_code: '859', bank: 'Kaspi', iban: 'KZ12722S000012345678',
  bic: 'CASPKZKA', kbe: '17', currency: 'KZT', is_default: true, missing: [],
}
const INCOMPLETE = { ...ENTITY, id: 6, name: 'ИП Юсубов', is_default: false, bank: '', iban: '', bic: '', kbe: '', payment_code: '', missing: ['bank', 'bic', 'iban', 'kbe', 'payment_code'] }
const ACCOUNT = { id: 1, client: null, carrier: null, legal_entity: 5, bank: 'Kaspi', bic: 'CASPKZKA', iban: 'KZ12722S000012345678', kbe: '17', currency: 'KZT', is_default: true, note: '', created_at: '2026-10-01T05:00:00Z' }
const base: MockRoutes = [
  ['GET', '/api/company/legal-entities/', { body: [ENTITY, INCOMPLETE] }],
  ['GET', /^\/api\/bank-accounts\/\?/, { body: [ACCOUNT] }],
  ['GET', '/api/company/legal-entities/5/', { body: { ...ENTITY, images: ['stamp'] } }],
  ['GET', /^\/api\/company\/legal-entities\/5\/images\/stamp\//, { body: '' }],
]

const openFirst = async () => {
  await userEvent.click((await screen.findAllByRole('button', { name: 'Изменить' }))[0]!)
  return screen.findByRole('dialog')
}
const saveButton = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Сохранить' })

describe('Реквизиты компании', () => {
  it('показывает юрлица и предупреждение о неполных реквизитах', async () => {
    loggedIn(base)
    renderApp('/settings/legal-entity')
    expect(await screen.findByText('ТОО Логистикс')).toBeInTheDocument()
    expect(screen.getByText('основное')).toBeInTheDocument()
    expect(screen.getByText('Счёт напечатается неполным')).toBeInTheDocument()
    expect(screen.getByText(/Не заполнено: банк, БИК, счёт, Кбе, код назначения платежа/)).toBeInTheDocument()
  })

  it('форма юрлица: поля, подписант и счета', async () => {
    const m = loggedIn(base)
    renderApp('/settings/legal-entity')
    const dialog = await openFirst()
    expect(within(dialog).getByLabelText(/^Сокращённое название/)).toHaveValue('ТОО Логистикс')
    expect(within(dialog).getByLabelText(/^ФИО подписанта/)).toHaveValue('Иванов И. И.')
    expect(within(dialog).getByLabelText(/^В лице кого/)).toHaveValue('')
    expect(within(dialog).getByLabelText(/^Свидетельство НДС/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/^ОГРН/)).toBeInTheDocument()
    expect(await within(dialog).findByText(/CASPKZKA/)).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'GET' && c.path === '/api/bank-accounts/?legal_entity=5')).toBe(true)
  })

  it('печать, подпись и логотип: загруженное видно, новый файл уходит на сервер', async () => {
    const m = loggedIn([
      ['POST', '/api/company/legal-entities/5/images/logo/', { body: { ...ENTITY, images: ['stamp', 'logo'] } }],
      ['DELETE', '/api/company/legal-entities/5/images/stamp/', { status: 200, body: { ...ENTITY, images: [] } }],
      ...base,
    ])
    renderApp('/settings/legal-entity')
    const dialog = await openFirst()
    expect(within(dialog).getByText('Печать, подпись и логотип')).toBeInTheDocument()
    await within(dialog).findByRole('button', { name: 'Заменить' })
    expect(within(dialog).getAllByRole('button', { name: 'Загрузить' })).toHaveLength(2)
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' })
    await userEvent.upload(within(dialog).getByLabelText('Файл: Логотип'), file)
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST' && c.path.endsWith('/images/logo/'))).toBe(true) })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Убрать: Печать' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/images/stamp/'))).toBe(true) })
  })

  it('картинка не того типа или слишком большая не уходит на сервер', async () => {
    const m = loggedIn(base)
    renderApp('/settings/legal-entity')
    const dialog = await openFirst()
    await within(dialog).findByRole('button', { name: 'Заменить' })
    await userEvent.upload(within(dialog).getByLabelText('Файл: Логотип'), new File(['x'], 'a.gif', { type: 'image/gif' }), { applyAccept: false })
    expect(await within(dialog).findByText('Нужен файл PNG, JPEG или WebP')).toBeInTheDocument()
    const big = new File([new Uint8Array(300 * 1024 + 1)], 'big.png', { type: 'image/png' })
    await userEvent.upload(within(dialog).getByLabelText('Файл: Подпись'), big)
    expect(await within(dialog).findByText(/Картинка больше 300 КБ/)).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('сохранение шлёт PATCH на юрлицо, строки обрезаны', async () => {
    const m = loggedIn([['PATCH', '/api/company/legal-entities/5/', { body: ENTITY }], ...base])
    renderApp('/settings/legal-entity')
    const dialog = await openFirst()
    await userEvent.type(within(dialog).getByLabelText(/^В лице кого/), ' директора Иванова И. И. ')
    await userEvent.click(saveButton(dialog))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PATCH')).toBe(true) })
    const body = m.calls.find((c) => c.method === 'PATCH')!.body as Record<string, string>
    expect(body.signer_genitive).toBe('директора Иванова И. И.')
    expect(body.name).toBe('ТОО Логистикс')
    expect(body).not.toHaveProperty('bank')
    expect(body).not.toHaveProperty('is_default')
  })

  it('неверный БИН и КНП ловятся до отправки', async () => {
    const m = loggedIn(base)
    renderApp('/settings/legal-entity')
    const dialog = await openFirst()
    const bin = within(dialog).getByLabelText(/^БИН/)
    await userEvent.clear(bin)
    await userEvent.type(bin, '12345')
    const code = within(dialog).getByLabelText(/^Код назначения платежа/)
    await userEvent.clear(code)
    await userEvent.type(code, '85')
    await userEvent.click(saveButton(dialog))
    expect(await within(dialog).findByText('БИН - 12 цифр')).toBeInTheDocument()
    expect(within(dialog).getByText('КНП - 3 цифры')).toBeInTheDocument()
    expect(bin).toHaveAttribute('aria-invalid', 'true')
    expect(m.calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('новое юрлицо создаётся POST-ом, счета - после сохранения', async () => {
    const m = loggedIn([['POST', '/api/company/legal-entities/', { status: 201, body: { ...ENTITY, id: 7 } }], ...base])
    renderApp('/settings/legal-entity')
    await userEvent.click(await screen.findByRole('button', { name: /Добавить юрлицо/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Банковские счета можно добавить после сохранения/)).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText(/^Сокращённое название/), 'ТОО Новое')
    await userEvent.click(saveButton(dialog))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST')).toBe(true) })
    expect((m.calls.find((c) => c.method === 'POST')!.body as Record<string, string>).name).toBe('ТОО Новое')
  })

  it('ошибка сервера ложится на поле', async () => {
    loggedIn([['PATCH', '/api/company/legal-entities/5/', { status: 400, body: { email: ['Введите правильный адрес электронной почты.'] } }], ...base])
    renderApp('/settings/legal-entity')
    const dialog = await openFirst()
    await userEvent.type(within(dialog).getByLabelText(/^Эл\. почта/, { selector: '#' + (within(dialog).getAllByLabelText(/^Эл\. почта/)[0] as HTMLElement).id }), 'a@b.kz')
    await userEvent.click(saveButton(dialog))
    expect(await within(dialog).findByText('Введите правильный адрес электронной почты.')).toBeInTheDocument()
  })

  it('без company.update кнопки отключены', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'company.update') } })
    renderApp('/settings/legal-entity')
    expect(await screen.findByRole('button', { name: /Добавить юрлицо/ })).toBeDisabled()
    expect((await screen.findAllByRole('button', { name: 'Изменить' }))[0]).toBeDisabled()
  })

  it('без company.view прямой заход даёт 403', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'company.view') } })
    renderApp('/settings/legal-entity')
    expect(await screen.findByText('Нет доступа')).toBeInTheDocument()
  })

  it('удаление неосновного юрлица с подтверждением', async () => {
    const m = loggedIn([['DELETE', '/api/company/legal-entities/6/', { status: 204, body: null }], ...base])
    renderApp('/settings/legal-entity')
    await userEvent.click(await screen.findByRole('button', { name: 'Удалить юрлицо ИП Юсубов' }))
    const confirm = await screen.findByRole('alertdialog')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE')).toBe(true) })
  })
})
