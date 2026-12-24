import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { mockFetch } from '../../test/fetchMock'
import { BRANDING } from '../../test/fixtures'
import { renderApp } from '../../test/renderApp'

const brand: Parameters<typeof mockFetch>[0][number] = ['GET', /^\/api\/branding\//, { body: BRANDING }]

describe('Регистрация', () => {
  it('регистрация закрыта: форма не показывается, на входе ссылки нет', async () => {
    mockFetch([brand, ['GET', '/api/auth/signup/', { body: { open: false } }]])
    renderApp('/register')
    expect(await screen.findByText('Регистрация сейчас закрыта')).toBeInTheDocument()
    expect(screen.queryByLabelText('Ваше имя')).not.toBeInTheDocument()
  })

  it('открыта без мессенджеров: на входе есть ссылка; одиночка отправляет заявку и ждёт', async () => {
    const m = mockFetch([
      brand,
      ['GET', '/api/auth/signup/', { body: { open: true } }],
      ['POST', '/api/auth/signup/', { status: 201, body: { phone: '+77005550102', company: 'ИП Ержан', review: 'pending' } }],
    ])
    renderApp('/login')
    expect(await screen.findByRole('link', { name: 'Зарегистрироваться' })).toHaveAttribute('href', '/register')
    await userEvent.click(screen.getByRole('link', { name: 'Зарегистрироваться' }))
    await userEvent.type(await screen.findByLabelText(/Ваше имя/), 'Ержан Тестов')
    await userEvent.type(screen.getByLabelText(/Телефон/), '8 700 555 01 02')
    await userEvent.type(screen.getByLabelText('Придумайте пароль'), 'Solo-pass-2026!x')
    await userEvent.type(screen.getByLabelText('Номер тягача'), '886AIA14')
    const submit = screen.getByRole('button', { name: 'Отправить заявку' })
    expect(submit).toBeDisabled()
    await userEvent.click(screen.getByLabelText('Согласен с условиями и обработкой данных'))
    await userEvent.click(submit)
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/auth/signup/' && c.method === 'POST')?.body).toMatchObject({ full_name: 'Ержан Тестов', phone: '+7 (700) 555-01-02', plate: '886AIA14', consent: true }) })
    expect(await screen.findByText('Заявка отправлена')).toBeInTheDocument()
  })

  it('ошибки сервера показываются у полей', async () => {
    mockFetch([brand, ['GET', '/api/auth/signup/', { body: { open: true } }], ['POST', '/api/auth/signup/', { status: 400, body: { phone: ['Этот номер уже зарегистрирован. Войдите в систему'] } }]])
    renderApp('/register')
    await userEvent.type(await screen.findByLabelText(/Ваше имя/), 'Ержан')
    await userEvent.type(screen.getByLabelText(/Телефон/), '87005550102')
    await userEvent.type(screen.getByLabelText('Придумайте пароль'), 'x')
    await userEvent.click(screen.getByLabelText('Согласен с условиями и обработкой данных'))
    await userEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }))
    expect(await screen.findByText('Этот номер уже зарегистрирован. Войдите в систему')).toBeInTheDocument()
  })

  it('компания: выбирает тип, указывает БИН и видит «Заявка отправлена» без входа', async () => {
    const m = mockFetch([
      brand,
      ['GET', '/api/auth/signup/', { body: { open: true, activities: ['solo', 'carrier', 'forwarder', 'forwarder_carrier'] } }],
      ['POST', '/api/auth/signup/', { status: 201, body: { phone: '+77005550201', company: 'ТОО Тест', review: 'pending' } }],
    ])
    renderApp('/register')
    expect(await screen.findAllByRole('radio')).toHaveLength(4)
    expect(screen.queryByLabelText(/Ваше имя/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /^Экспедитор ?Нанимаем/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Дальше' }))
    expect(screen.queryByLabelText('Номер тягача')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/Ваше имя/), 'Айгуль')
    await userEvent.type(screen.getByLabelText(/Телефон/), '87005550201')
    await userEvent.type(screen.getByLabelText('Придумайте пароль'), 'Firm-pass-2026!x')
    await userEvent.type(screen.getByLabelText(/Наименование компании/), 'ТОО Тест')
    await userEvent.type(screen.getByLabelText(/БИН или ИИН/), '123456789012')
    await userEvent.click(screen.getByLabelText('Согласен с условиями и обработкой данных'))
    await userEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }))
    expect(await screen.findByText('Заявка отправлена')).toBeInTheDocument()
    expect(m.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ activity: 'forwarder', bin: '123456789012', company_name: 'ТОО Тест' })
    expect(m.calls.some((c) => c.path === '/api/auth/login/')).toBe(false)
  })

  it('вход до подтверждения показывает «Заявка на рассмотрении»', async () => {
    mockFetch([brand, ['GET', '/api/auth/signup/', { body: { open: false } }], ['POST', '/api/auth/login/', { status: 403, body: { detail: 'x', code: 'company_pending' } }]])
    renderApp('/login')
    await userEvent.type(await screen.findByLabelText('Номер телефона'), '87005550201')
    await userEvent.type(screen.getByLabelText('Пароль'), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Войти' }))
    expect(await screen.findByText('Заявка на рассмотрении')).toBeInTheDocument()
  })
})

describe('Регистрация с ЭЦП', () => {
  const open = ['GET', '/api/auth/signup/', { body: { open: true, activities: ['solo', 'carrier', 'forwarder'], channels: [], egov: true } }] as [string, string, { body: unknown }]
  const start = ['POST', '/api/auth/egov/', { status: 201, body: { secret: 's1', qr: 'data:image/png;base64,AA==', mobile: 'https://m.egov.kz/m', business: 'https://m.egov.kz/b', expires_at: new Date(Date.now() + 9e5).toISOString() } }] as [string, string, { status: number; body: unknown }]
  const run = ['POST', '/api/auth/egov/run/', { body: { ok: true } }] as [string, string, { body: unknown }]
  const choose = async (name: RegExp) => {
    await userEvent.click(await screen.findByRole('radio', { name }))
    await userEvent.click(screen.getByRole('button', { name: 'Дальше' }))
  }

  it('подписанная компания: данные заблокированы, вместо БИН уходит секрет подписи', async () => {
    window.sessionStorage.clear()
    let checks = 0
    const m = mockFetch([
      ['GET', '/api/branding/', { body: BRANDING }], open, start, run,
      ['POST', '/api/auth/egov/check/', () => ({ body: ++checks === 1 ? { status: 'waiting', running: false, opened: false } : { status: 'signed', full_name: 'Иванов Иван', company_name: 'ТОО "Пример"', bin: '123456789013', company: true } })],
      ['POST', '/api/auth/signup/', { status: 400, body: { bin: ['Компания с этим БИН/ИИН уже есть'] } }],
    ])
    renderApp('/register')
    await choose(/^Экспедитор/)
    await userEvent.click(await screen.findByRole('button', { name: 'Через eGov' }))
    expect(await screen.findByRole('link', { name: /eGov Business/ })).toHaveAttribute('href', 'https://m.egov.kz/b')
    expect(await screen.findByText('ТОО "Пример"', undefined, { timeout: 5000 })).toBeInTheDocument()
    expect(m.calls.some((c) => c.path === '/api/auth/egov/run/')).toBe(true)
    expect(screen.queryByLabelText('БИН или ИИН')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Телефон'), '7005550102')
    await userEvent.type(screen.getByLabelText('Придумайте пароль'), 'Solo-pass-2026!x')
    await userEvent.click(screen.getByRole('checkbox', { name: /Согласен/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Начать работу' }))
    expect(await screen.findByText('Компания с этим БИН/ИИН уже есть')).toBeInTheDocument()
    expect(m.calls.find((c) => c.path === '/api/auth/signup/' && c.method === 'POST')?.body).toMatchObject({ activity: 'forwarder', egov: 's1' })
  }, 15_000)

  it('одиночке ЭЦП не предлагаем, компания может заполнить вручную', async () => {
    window.sessionStorage.clear()
    mockFetch([['GET', '/api/branding/', { body: BRANDING }], open])
    renderApp('/register')
    await choose(/^Водитель-собственник/)
    expect(await screen.findByLabelText('Номер тягача')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Назад' }))
    await choose(/^Перевозчик/)
    await userEvent.click(await screen.findByRole('button', { name: 'Заполнить вручную' }))
    expect(await screen.findByLabelText('БИН или ИИН')).toBeInTheDocument()
  })
})
