import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { loggedIn } from '../test/harness'
import { renderApp } from '../test/renderApp'
import { START_DONE_KEY } from './StartPageRedirect'

const profile = (start_page: string) => ({ full_name: 'А', email: 'a@x.kz', phone: null, role_name: 'Админ', position_name: null, contact_phone: '', orders_scope: 'all' as const, start_page, default_legal_entity: null })

describe('Стартовая страница после входа', () => {
  beforeEach(() => { sessionStorage.removeItem(START_DONE_KEY) })

  it('со стартом «Заказы» вход на корень открывает список заказов', async () => {
    loggedIn([], { session: { profile: profile('orders') } })
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Заказы' })).toBeInTheDocument()
  })

  it('без выбранной страницы остаётся дашборд', async () => {
    loggedIn([], { session: { profile: profile('') } })
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Дашборд' })).toBeInTheDocument()
  })
})
