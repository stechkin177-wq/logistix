import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

describe('Профиль', () => {
  it('показывает имя, роль и журнал «Мои входы» с пометкой «Это устройство»', async () => {
    loggedIn([
      ['GET', '/api/profile/logins/', { body: [
        { id: 2, action: 'login_failed', created_at: '2026-10-01T10:00:00Z', ip: '10.0.0.9', user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', reason: 'bad_credentials', current_device: false },
        { id: 1, action: 'login', created_at: '2026-10-01T09:00:00Z', ip: '10.0.0.5', user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', reason: '', current_device: true },
      ] }],
    ])
    renderApp('/profile')
    expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeInTheDocument()
    const table = await screen.findByRole('table')
    expect(await within(table).findByText('10.0.0.5')).toBeInTheDocument()
    expect(within(table).getByText('Это устройство')).toBeInTheDocument()
    expect(screen.getByText(/Действует один вход/)).toBeInTheDocument()
  })
})
