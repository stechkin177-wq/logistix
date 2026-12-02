import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { mockFetch } from '../../test/fetchMock'
import { BRANDING } from '../../test/fixtures'
import { renderApp } from '../../test/renderApp'

const brand: Parameters<typeof mockFetch>[0][number] = ['GET', /^\/api\/branding\//, { body: BRANDING }]

describe('Регистрация одиночки', () => {
  it('регистрация закрыта: форма не показывается, на входе ссылки нет', async () => {
    mockFetch([brand, ['GET', '/api/auth/signup/', { body: { open: false } }]])
    renderApp('/register')
    expect(await screen.findByText('Регистрация сейчас закрыта')).toBeInTheDocument()
    expect(screen.queryByLabelText('Ваше имя')).not.toBeInTheDocument()
  })

  it('открыта: на входе есть ссылка; форма отправляет данные и затем входит по телефону и паролю', async () => {
    const m = mockFetch([
      brand,
      ['GET', '/api/auth/signup/', { body: { open: true } }],
      ['POST', '/api/auth/signup/', { status: 201, body: { phone: '+77005550102', company: 'ИП Ержан' } }],
      ['POST', '/api/auth/login/', { status: 401, body: { detail: 'x' } }],
    ])
    renderApp('/login')
    expect(await screen.findByRole('link', { name: 'Я перевозчик-одиночка: зарегистрироваться' })).toHaveAttribute('href', '/register')
    await userEvent.click(screen.getByRole('link', { name: 'Я перевозчик-одиночка: зарегистрироваться' }))
    await userEvent.type(await screen.findByLabelText(/Ваше имя/), 'Ержан Тестов')
    await userEvent.type(screen.getByLabelText(/Телефон/), '8 700 555 01 02')
    await userEvent.type(screen.getByLabelText(/Пароль/), 'Solo-pass-2026!x')
    await userEvent.type(screen.getByLabelText('Номер тягача'), '886AIA14')
    const submit = screen.getByRole('button', { name: 'Зарегистрироваться' })
    expect(submit).toBeDisabled()
    await userEvent.click(screen.getByLabelText('Согласен с условиями и обработкой данных'))
    await userEvent.click(submit)
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/auth/signup/' && c.method === 'POST')?.body).toMatchObject({ full_name: 'Ержан Тестов', phone: '8 700 555 01 02', plate: '886AIA14', consent: true }) })
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/auth/login/')).toBe(true) })
  })

  it('ошибки сервера показываются у полей', async () => {
    mockFetch([brand, ['GET', '/api/auth/signup/', { body: { open: true } }], ['POST', '/api/auth/signup/', { status: 400, body: { phone: ['Этот номер уже зарегистрирован. Войдите в систему'] } }]])
    renderApp('/register')
    await userEvent.type(await screen.findByLabelText(/Ваше имя/), 'Ержан')
    await userEvent.type(screen.getByLabelText(/Телефон/), '87005550102')
    await userEvent.type(screen.getByLabelText(/Пароль/), 'x')
    await userEvent.click(screen.getByLabelText('Согласен с условиями и обработкой данных'))
    await userEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }))
    expect(await screen.findByText('Этот номер уже зарегистрирован. Войдите в систему')).toBeInTheDocument()
  })
})
