import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetchMock'
import { BRANDING } from '../../test/fixtures'
import { renderApp } from '../../test/renderApp'
import { saveAttempt } from './messenger'

type Route = Parameters<typeof mockFetch>[0][number]
const brand: Route = ['GET', /^\/api\/branding\//, { body: BRANDING }]
const open: Route = ['GET', '/api/auth/signup/', { body: { open: true, activities: ['solo', 'carrier'], channels: ['telegram', 'whatsapp'], terms: true } }]
const start: Route = ['POST', '/api/auth/messenger/', { status: 201, body: { secret: 's1', link: 'https://t.me/logi_bot?start=login_ABC' } }]
const check = (body: unknown): Route => ['POST', '/api/auth/messenger/check/', { body }]

describe('Вход через мессенджер', () => {
  const tab = { location: { href: '' }, opener: {}, close: vi.fn() }
  beforeEach(() => { saveAttempt(null); vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window) })
  afterEach(() => { saveAttempt(null); vi.restoreAllMocks() })

  it('вход: пароль сразу, мессенджеры значками, регистрация отдельно', async () => {
    mockFetch([brand, open])
    renderApp('/login')
    expect(await screen.findByRole('heading', { name: 'Вход' })).toBeInTheDocument()
    expect(screen.getByLabelText('Пароль')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Через Telegram' })).toHaveTextContent('')
    await userEvent.click(screen.getByRole('link', { name: 'Зарегистрироваться' }))
    expect(await screen.findByRole('heading', { name: 'Регистрация' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Пароль')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Нет мессенджера? Оставить заявку' }))
    expect(await screen.findByRole('heading', { name: 'Чем вы занимаетесь?' })).toBeInTheDocument()
  })

  it('телефон с маской; email - только по служебному адресу', async () => {
    mockFetch([brand, open])
    const page = renderApp('/login')
    const phone = await screen.findByLabelText('Номер телефона')
    await userEvent.type(phone, '777')
    expect(phone).toHaveValue('+7 (777')
    await userEvent.type(screen.getByLabelText('Пароль'), 'x')
    expect(screen.getByRole('button', { name: 'Войти' })).toBeDisabled()
    page.unmount()
    renderApp('/login/email')
    expect(await screen.findByLabelText('Email')).toBeInTheDocument()
  })

  it('вход с незнакомым номером предлагает анкету, номер второй раз не подтверждается', async () => {
    mockFetch([brand, open, start, check({ status: 'new', phone: '+77005550102', channel: 'telegram' })])
    renderApp('/login')
    await userEvent.click(await screen.findByRole('button', { name: 'Через Telegram' }))
    expect(await screen.findByText(/Аккаунта с номером \+77005550102 нет/)).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('link', { name: 'Зарегистрироваться' })[0]!)
    expect(await screen.findByRole('heading', { name: 'Чем вы занимаетесь?' })).toBeInTheDocument()
  })

  it('физлицо: вместо названия и БИН только ИИН', async () => {
    const m = mockFetch([brand, open, ['POST', '/api/auth/signup/', { status: 201, body: { review: 'pending' } }]])
    saveAttempt({ secret: 's1', link: 'x', channel: 'whatsapp', phone: '+77005550102' })
    renderApp('/register')
    await userEvent.click(await screen.findByRole('radio', { name: /^Перевозчик/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Дальше' }))
    await userEvent.click(screen.getByLabelText('Без компании, работаю как физлицо'))
    expect(screen.queryByLabelText('Наименование компании')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Ваше имя'), 'Айгуль')
    await userEvent.type(screen.getByLabelText('Придумайте пароль'), 'Firm-pass-2026!x')
    await userEvent.type(screen.getByLabelText('ИИН'), '900101300017')
    await userEvent.click(screen.getByLabelText('Согласен с условиями и обработкой данных'))
    await userEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }))
    expect(await screen.findByText('Заявка отправлена')).toBeInTheDocument()
    expect(m.calls.find((c) => c.path === '/api/auth/signup/' && c.method === 'POST')?.body).toMatchObject({ person: true, company_name: '', bin: '900101300017' })
  })

  it('новый номер: анкета без телефона, с паролем, заявка уходит с секретом', async () => {
    const m = mockFetch([brand, open, start, check({ status: 'new', phone: '+77005550102', channel: 'telegram' }),
      ['POST', '/api/auth/signup/', { status: 201, body: { phone: '+77005550102', company: 'ТОО Тест', review: 'pending' } }]])
    renderApp('/register')
    await userEvent.click(await screen.findByRole('button', { name: 'Через Telegram' }))
    await waitFor(() => { expect(tab.location.href).toBe('https://t.me/logi_bot?start=login_ABC') })
    await userEvent.click(await screen.findByRole('radio', { name: /^Перевозчик/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Дальше' }))
    expect(screen.getByText('+77005550102')).toBeInTheDocument()
    expect(screen.queryByLabelText('Телефон')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Придумайте пароль'), 'Firm-pass-2026!x')
    expect(screen.getByRole('link', { name: 'Прочитать условия' })).toHaveAttribute('href', '/terms')
    await userEvent.type(screen.getByLabelText('Ваше имя'), 'Айгуль')
    await userEvent.type(screen.getByLabelText('БИН или ИИН'), '123456789013')
    await userEvent.type(screen.getByLabelText('Наименование компании'), 'ТОО Тест')
    await userEvent.click(screen.getByLabelText('Согласен с условиями и обработкой данных'))
    await userEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }))
    expect(await screen.findByText('Проверим данные и напишем в Telegram, когда откроем доступ')).toBeInTheDocument()
    const sent = m.calls.find((c) => c.path === '/api/auth/signup/' && c.method === 'POST')?.body
    expect(sent).toMatchObject({ secret: 's1', activity: 'carrier', consent: true, marketing: false })
    expect(sent).not.toHaveProperty('phone')
  })

  it('иностранный номер и аккаунт платформы: понятное объяснение', async () => {
    mockFetch([brand, open, start, check({ status: 'failed', reason: 'foreign' })])
    const first = renderApp('/login')
    await userEvent.click(await screen.findByRole('button', { name: 'Через Telegram' }))
    expect(await screen.findByText('Пока принимаем только номера, которые начинаются с +7')).toBeInTheDocument()
    first.unmount()
    mockFetch([brand, open, start, check({ status: 'password' })])
    renderApp('/login')
    await userEvent.click(await screen.findByRole('button', { name: 'Через Telegram' }))
    expect(await screen.findByText('Этот аккаунт входит только по паролю')).toBeInTheDocument()
    expect(screen.getByLabelText('Пароль')).toBeInTheDocument()
  })

  it('пока ждём - можно открыть чат ещё раз или выбрать другой способ', async () => {
    mockFetch([brand, open, start, check({ status: 'waiting' })])
    renderApp('/login')
    await userEvent.click(await screen.findByRole('button', { name: 'Через Telegram' }))
    expect(await screen.findByRole('link', { name: 'Открыть Telegram' })).toHaveAttribute('href', 'https://t.me/logi_bot?start=login_ABC')
    await userEvent.click(screen.getByRole('button', { name: 'Другой способ' }))
    expect(await screen.findByRole('button', { name: 'Через Telegram' })).toBeInTheDocument()
  })
})
