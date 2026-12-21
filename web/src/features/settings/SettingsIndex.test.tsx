import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loggedIn } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('/settings и финансы', () => {
  it('/settings - главная настроек: доступные разделы по группам и поиск', async () => {
    loggedIn([], { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'company.view') } })
    renderApp('/settings')
    const org = await screen.findByRole('region', { name: 'Организация' })
    expect(within(org).getByRole('link', { name: 'Пользователи' })).toHaveAttribute('href', '/settings/users')
    // без company.view нет «Компании»
    expect(within(org).queryByRole('link', { name: 'Компания' })).not.toBeInTheDocument()
    await userEvent.setup().type(screen.getByRole('searchbox', { name: 'Найти настройку' }), 'роли')
    await waitFor(() => { expect(screen.queryByRole('link', { name: 'Пользователи' })).not.toBeInTheDocument() })
    expect(screen.getByRole('link', { name: 'Роли и права' })).toBeInTheDocument()
  })

  it('без прав на настройки /settings - 403', async () => {
    loggedIn([], { session: { permissions: ['orders.view'] } })
    renderApp('/settings')
    expect(await screen.findByText('Нет доступа')).toBeInTheDocument()
  })

  it('/finance - рабочий раздел с вкладками, без «Раздел готовится»', async () => {
    loggedIn([])
    renderApp('/finance')
    expect(await screen.findByRole('tab', { name: 'Курсы' })).toBeInTheDocument()
    expect(screen.queryByText('Раздел готовится')).not.toBeInTheDocument()
  })
})
