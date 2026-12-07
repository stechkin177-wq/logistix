import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeIssued } from '../../test/documents'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { renderApp } from '../../test/renderApp'
import type { InvoiceDocContent } from './types'

const content = (over: Partial<InvoiceDocContent> = {}): InvoiceDocContent => ({
  ...makeIssued({ id: 4, kind: 'invoice_print', number: 'СЧ-1' }),
  title: 'Счёт на оплату', body_html: '<p>Итого 1000</p>', header_html: '', footer_html: '', css: '',
  page: { size: 'A4', landscape: false, margins: { top: 20, right: 15, bottom: 20, left: 15 } },
  manual_edited: false, stale: false, edited_at: null, edited_by: null, ...over,
} as InvoiceDocContent)

const routes = (c: InvoiceDocContent): MockRoutes => [
  ['GET', '/api/documents/issued/4/content/', { body: c }],
  ['POST', '/api/documents/issued/4/preview/', { body: { html: '<p>Итого 1000</p>' } }],
  ['GET', '/api/documents/capabilities/', { body: { pdf_available: false } }],
]

afterEach(() => { vi.unstubAllGlobals() })

describe('Страница «Документ» (печатная форма счёта)', () => {
  it('показывает кнопки действий и вкладки Правка / Просмотр', async () => {
    loggedIn(routes(content()))
    renderApp('/documents/4')
    expect(await screen.findByRole('button', { name: 'Печать' })).toBeInTheDocument()
    for (const name of ['История', 'Стили', 'Сохранить']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    expect(screen.getByRole('tab', { name: 'Правка' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Просмотр' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Из счёта' })).not.toBeInTheDocument()
  })

  it('счёт изменился после ручной правки: предупреждение и «Из счёта» с подтверждением', async () => {
    const m = loggedIn([
      ...routes(content({ manual_edited: true, stale: true })),
      ['POST', '/api/documents/issued/4/reset/', { body: content() }],
    ])
    renderApp('/documents/4')
    expect((await screen.findAllByText(/вручную/)).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Из счёта' }))
    expect(m.calls.some((c) => c.path.endsWith('/reset/'))).toBe(false) // без подтверждения не сбрасывает
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Из счёта' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path.endsWith('/reset/'))).toBe(true) })
  })
})
