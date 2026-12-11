import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const widths = { orders: { number: 220 } }

describe('Настроить интерфейс', () => {
  it('открывается из меню пользователя; «Таблицы» сбрасывают ширину колонок на сервере', async () => {
    const m = loggedIn(
      [['PATCH', '/api/profile/interface/', { body: { nav: {}, table_widths: {} } }]],
      { session: { interface: { nav: {}, table_widths: widths } } },
    )
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Меню профиля' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Настроить интерфейс' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('tab', { name: 'Порядок меню' })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('tab', { name: 'Таблицы' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сбросить ширину колонок: Заказы' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH' && c.path === '/api/profile/interface/')?.body).toEqual({ table_widths: {} }) })
  })

  it('«Порядок меню»: разделитель добавляется и сохраняется вместе с порядком', async () => {
    const m = loggedIn([['PATCH', '/api/profile/interface/', { body: { nav: {}, table_widths: {} } }]])
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Меню профиля' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Настроить интерфейс' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Добавить разделитель' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => {
      const body = m.calls.find((c) => c.method === 'PATCH' && c.path === '/api/profile/interface/')?.body as { nav: { items: unknown[] } } | undefined
      expect(body?.nav.items.some((n) => typeof n === 'object' && n !== null && 'divider' in n)).toBe(true)
    })
  })

  it('«Таблицы»: переключатель колонки сохраняет скрытые колонки; «Показать все» возвращает', async () => {
    const m = loggedIn(
      [['PATCH', '/api/profile/interface/', { body: { nav: {}, table_widths: {}, table_hidden: { orders: ['manager'] } } }]],
      { session: { interface: { nav: {}, table_widths: {}, table_hidden: {} } } },
    )
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Меню профиля' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Настроить интерфейс' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('tab', { name: 'Таблицы' }))
    // название/номер записи скрыть нельзя
    expect(within(dialog).getByRole('checkbox', { name: 'Заказы: колонка «Номер»' })).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Заказы: колонка «Менеджер»' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH' && c.path === '/api/profile/interface/')?.body).toEqual({ table_hidden: { orders: ['manager'] } }) })
    await waitFor(() => { expect(within(dialog).getByRole('checkbox', { name: 'Заказы: колонка «Менеджер»' })).not.toBeChecked() })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Показать все колонки: Заказы' }))
    await waitFor(() => { expect(m.calls.filter((c) => c.method === 'PATCH').at(-1)?.body).toEqual({ table_hidden: {} }) })
  })
})
