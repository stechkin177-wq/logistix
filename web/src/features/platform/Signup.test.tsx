import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { platformLoggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const STATE = { enabled: false, plan_code: 'solo', company_enabled: true, company_approval: true, company_plan_code: '', activities: ['carrier', 'forwarder'], per_ip_per_day: 3, per_day_total: 100, terms_text: '', plan_found: true, driver_cabinet: true, plans: [{ code: 'solo', name: 'Одиночка' }, { code: 'start', name: 'Старт' }] }

describe('Центр управления: регистрация', () => {
  it('показывает состояние и включает регистрацию', async () => {
    const m = platformLoggedIn([
      ['GET', '/api/platform/signup/', { body: STATE }],
      ['PATCH', '/api/platform/signup/', { body: { ...STATE, enabled: true } }],
    ])
    renderApp('/platform/signup')
    expect(await screen.findByText('Закрыта')).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Разрешить самостоятельную регистрацию'))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ enabled: true }) })
    await waitFor(() => { expect(screen.getAllByText('Открыта')).toHaveLength(2) })
  })

  it('администратор платформы видит настройки, но менять не может', async () => {
    platformLoggedIn([['GET', '/api/platform/signup/', { body: STATE }]], { role: 'admin' })
    renderApp('/platform/signup')
    expect(await screen.findByText('Менять настройки может только владелец платформы.')).toBeInTheDocument()
    expect(screen.getByLabelText('Разрешить самостоятельную регистрацию')).toBeDisabled()
  })

  it('подтверждение компаний можно отключить', async () => {
    const m = platformLoggedIn([['GET', '/api/platform/signup/', { body: STATE }], ['PATCH', '/api/platform/signup/', { body: { ...STATE, company_approval: false } }]])
    renderApp('/platform/signup')
    expect(await screen.findByText('Перевозчик, Экспедитор')).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Открывать доступ только после подтверждения'))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ company_approval: false }) })
  })
})
