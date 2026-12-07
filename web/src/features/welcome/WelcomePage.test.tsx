import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loggedIn } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

afterEach(() => {
  vi.unstubAllGlobals()
})

const setup = (extra = {}) => ({
  profiles: ['forwarder'],
  steps: [
    { key: 'legal_entity', done: true },
    { key: 'staff', done: false },
    { key: 'mail', done: false },
  ],
  done_count: 1,
  total: 3,
  dismissed: false,
  ...extra,
})

describe('Настройка компании', () => {
  it('показывает прогресс и шаги с кнопкой «Перейти»; готовые помечены', async () => {
    loggedIn([['GET', '/api/company/setup/', { body: setup() }]])
    renderApp('/welcome')
    expect(await screen.findByText('Готово 1 из 3')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Прогресс настройки' })).toHaveAttribute('aria-valuenow', '33')
    const staff = screen.getByText('Сотрудники').closest('li')!
    expect(within(staff).getByRole('link', { name: /Перейти/ })).toHaveAttribute('href', '/settings/users')
    const done = screen.getByText('Реквизиты компании').closest('li')!
    expect(within(done).getByText('готово')).toBeInTheDocument()
  })

  it('«Всё готово, начать работу» отправляет dismiss и ведёт на главную', async () => {
    const m = loggedIn([
      ['GET', '/api/company/setup/', { body: setup() }],
      ['POST', '/api/company/setup/dismiss/', { body: setup({ dismissed: true }) }],
    ])
    const { router } = renderApp('/welcome')
    await userEvent.click(await screen.findByRole('button', { name: 'Всё готово, начать работу' }))
    await waitFor(() => { expect(m.count('POST', '/api/company/setup/dismiss/')).toBe(1) })
    await waitFor(() => { expect(router.state.location.pathname).toBe('/') })
  })

  it('без права company.update мастер не запрашивается', async () => {
    const m = loggedIn([], { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'company.update') } })
    renderApp('/welcome')
    await screen.findByText('Настройка компании')
    expect(m.count('GET', '/api/company/setup/')).toBe(0)
  })
})
