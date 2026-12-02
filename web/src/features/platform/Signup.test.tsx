import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { platformLoggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const STATE = { enabled: false, plan_code: 'solo', per_ip_per_day: 3, per_day_total: 100, plan_found: true, plans: [{ code: 'solo', name: 'Одиночка' }, { code: 'start', name: 'Старт' }] }

describe('Центр управления: регистрация одиночек', () => {
  it('показывает состояние и включает регистрацию', async () => {
    const m = platformLoggedIn([
      ['GET', '/api/platform/signup/', { body: STATE }],
      ['PATCH', '/api/platform/signup/', { body: { ...STATE, enabled: true } }],
    ])
    renderApp('/platform/signup')
    expect(await screen.findByText('Закрыта')).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Разрешить самостоятельную регистрацию'))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ enabled: true }) })
    expect(await screen.findByText('Открыта')).toBeInTheDocument()
  })

  it('администратор платформы видит настройки, но менять не может', async () => {
    platformLoggedIn([['GET', '/api/platform/signup/', { body: STATE }]], { role: 'admin' })
    renderApp('/platform/signup')
    expect(await screen.findByText('Менять настройки может только владелец платформы.')).toBeInTheDocument()
    expect(screen.getByLabelText('Разрешить самостоятельную регистрацию')).toBeDisabled()
  })
})
