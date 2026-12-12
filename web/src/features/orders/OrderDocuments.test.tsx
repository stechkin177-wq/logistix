import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { CURRENCIES, ORDER_STATUSES, handbookBody, makeOrder } from '../../test/orders'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'
import type { OrderDocument } from './documentsApi'

const doc: OrderDocument = {
  id: 31, client: 7, carrier: null, party_name: 'ТОО Ромашка', kind: 'other', doc_type: null, doc_type_name: 'Заявка заказчика',
  status: null, status_name: 'Черновик', template: null, template_name: null, number: 'З-1', date: '2026-05-01', valid_until: null,
  title: 'Заявка по заказу', comment: '', currency: 'KZT', is_default: false, file_name: 'scan.pdf', has_file: true, source: 'manual',
  document: null, is_expired: false, in_use: false, trips: [], trips_count: 0, created_by_name: 'Админ', created_at: '2026-05-01T10:00:00Z',
  order: 5, document_kind: null, editable: false, regenerable: false, trip: null,
}

const common = [
  ['GET', '/api/handbooks/?code=order_status', { body: handbookBody('order_status', ORDER_STATUSES) }],
  ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
  ['GET', '/api/handbooks/?code=party_document_kind', { body: handbookBody('party_document_kind', []) }],
  ['GET', '/api/handbooks/?code=document_status', { body: handbookBody('document_status', []) }],
  ['GET', '/api/users/', { body: [] }],
  ['GET', '/api/clients/7/', { body: { id: 7, name: 'ТОО Ромашка', contacts: [] } }],
  ['GET', '/api/orders/5/', { body: makeOrder() }],
  ['GET', /^\/api\/documents\/templates\//, { body: page([]) }],
  ['GET', /^\/api\/trips\//, { body: page([]) }],
] as MockRoutes

describe('Вкладка «Документы» заказа', () => {
  it('пусто: заглушка и «Добавить»; кнопки «Заявка клиента» в шапке нет', async () => {
    loggedIn([['GET', /^\/api\/order-documents\//, { body: page([]) }], ...common])
    renderApp('/orders/5?tab=documents')
    expect(await screen.findByText('Документов нет')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Добавить/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Заявка клиента' })).not.toBeInTheDocument()
  })

  it('строка: удаление с подтверждением', async () => {
    const m = loggedIn([
      ['GET', /^\/api\/order-documents\//, { body: page([doc]) }],
      ['DELETE', '/api/order-documents/31/', { status: 204, body: null }],
      ...common,
    ])
    renderApp('/orders/5?tab=documents')
    expect(await screen.findByText('Заявка по заказу')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Ещё действия с документом' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Удалить/ }))
    expect(await screen.findByText('Удалить документ?')).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'DELETE')).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Удалить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE' && c.path === '/api/order-documents/31/')).toBe(true) })
  })

  it('без documents.create «Добавить» недоступна', async () => {
    loggedIn([['GET', /^\/api\/order-documents\//, { body: page([doc]) }], ...common], { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'documents.create') } })
    renderApp('/orders/5?tab=documents')
    await screen.findByText('Заявка по заказу')
    expect(screen.getByRole('button', { name: /Добавить/ })).toBeDisabled()
  })

  it('диалог «Новый документ»: переключатель Шаблон / Файл', async () => {
    loggedIn([['GET', /^\/api\/order-documents\//, { body: page([]) }], ...common])
    renderApp('/orders/5?tab=documents')
    await userEvent.click(await screen.findByRole('button', { name: /Добавить/ }))
    expect(await screen.findByLabelText(/^Шаблон/, { selector: 'button, input, [role=combobox]' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'Прикреплённый файл' }))
    expect(screen.getByLabelText('Файл')).toBeInTheDocument()
  })

  it('правка текста открывается окном поверх заказа, а не страницей; «Закрыть» возвращает к вкладке', async () => {
    const editable: OrderDocument = { ...doc, document: 4, editable: true, has_file: false, file_name: '', document_kind: 'order_request', template_name: 'Заявка клиента' }
    const content = {
      id: 4, kind: 'order_request', number: 'З-1', title: 'Заявка по заказу', body_html: '<p>Текст заявки</p>', header_html: '', footer_html: '', css: '',
      page: { size: 'A4', landscape: false, margins: { top: 20, right: 15, bottom: 20, left: 15 } }, manual_edited: false, stale: false,
      edited_at: null, edited_by: null, order: { id: 5, number: 'ORD-1' }, invoice: null, client: null, created_at: '2026-05-01T10:00:00Z',
      created_by: null, template_name: 'Заявка клиента',
    }
    loggedIn([
      ['GET', /^\/api\/order-documents\//, { body: page([editable]) }],
      ['GET', '/api/documents/issued/4/content/', { body: content }],
      ['POST', '/api/documents/issued/4/preview/', { body: { html: '<p>x</p>' } }],
      ['GET', '/api/documents/capabilities/', { body: { pdf_available: false } }],
      ...common,
    ])
    renderApp('/orders/5?tab=documents')
    await userEvent.click(await screen.findByRole('button', { name: 'Заявка по заказу' }))
    const dialog = await screen.findByRole('dialog', { name: 'Заявка по заказу' })
    expect(within(dialog).getByRole('button', { name: 'Сохранить' })).toBeInTheDocument()
    expect(screen.getByRole('table', { hidden: true })).toBeInTheDocument() // таблица документов заказа осталась под окном
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Закрыть' })[0] as HTMLElement)
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: 'Заявка по заказу' })).not.toBeInTheDocument() })
  })
})
