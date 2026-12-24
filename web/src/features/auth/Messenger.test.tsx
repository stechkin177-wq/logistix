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

  it('показывает подключённые способы, пароль - по нажатию', async () => {
    mockFetch([brand, open])
    renderApp('/login')
    expect(await screen.findByRole('button', { name: 'Через Telegram' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Через WhatsApp' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Пароль')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Войти по паролю' }))
    expect(screen.getByLabelText('Пароль')).toBeInTheDocument()
  })

  it('новый номер: анкета без телефона и пароля, заявка уходит с секретом', async () => {
    const m = mockFetch([brand, open, start, check({ status: 'new', phone: '+77005550102', channel: 'telegram' }),
      ['POST', '/api/auth/signup/', { status: 201, body: { phone: '+77005550102', company: 'ТОО Тест', review: 'pending' } }]])
    renderApp('/login')
    await userEvent.click(await screen.findByRole('button', { name: 'Через Telegram' }))
    await waitFor(() => { expect(tab.location.href).toBe('https://t.me/logi_bot?start=login_ABC') })
    await userEvent.click(await screen.findByRole('radio', { name: /^Перевозчик/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Дальше' }))
    expect(screen.getByText('+77005550102')).toBeInTheDocument()
    expect(screen.queryByLabelText('Пароль')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Прочитать условия' })).toHaveAttribute('href', '/terms')
    await userEvent.type(screen.getByLabelText('Ваше имя'), 'Айгуль')
    await userEvent.type(screen.getByLabelText('БИН или ИИН'), '123456789013')
    await userEvent.type(screen.getByLabelText('Название компании'), 'ТОО Тест')
    await userEvent.click(screen.getByLabelText('Согласен с условиями и обработкой данных'))
    await userEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }))
    expect(await screen.findByText('Проверим компанию и напишем в Telegram, когда откроем доступ')).toBeInTheDocument()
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
