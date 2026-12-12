import { act, render, screen } from '@testing-library/react'
import { MutationObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emitApiWrite } from '../api/events'
import i18n from '../i18n'
import { makeMutationCache } from './mutationToast'
import { Toaster } from './Toaster'
import { dismissToast } from './toast'

function setup(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <Toaster />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  )
}

const client = () => new QueryClient({ mutationCache: makeMutationCache() })

describe('уведомления по meta.toast мутации', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    act(() => { for (let i = 1; i < 200; i++) dismissToast(i) })
    vi.useRealTimers()
  })

  it('успех: конкретный зелёный текст, запасное «Создано» не добавляется', async () => {
    const qc = client()
    setup(qc)
    await act(async () => {
      emitApiWrite({ method: 'POST', path: '/clients/' })
      await new MutationObserver(qc, { mutationFn: () => Promise.resolve({ id: 1 }), meta: { toast: 'toasts.parties.clients.created' } }).mutate()
      vi.advanceTimersByTime(300)
    })
    const items = screen.getAllByRole('status')
    expect(items).toHaveLength(1)
    expect(items[0]).toHaveTextContent('Клиент создан')
    expect(items[0]).toHaveAttribute('data-kind', 'success')
  })

  it('удаление в корзину: описание «Можно вернуть из корзины»; функция выбирает текст по аргументам', async () => {
    const qc = client()
    setup(qc)
    await act(async () => {
      await new MutationObserver(qc, {
        mutationFn: (id: number) => Promise.resolve(id),
        meta: { toast: (_d: unknown, v: number) => ({ key: v === 1 ? 'toasts.parties.clients.deleted' : 'toasts.parties.carriers.deleted', trash: true }) },
      }).mutate(2)
    })
    expect(screen.getByRole('status')).toHaveTextContent('Перевозчик удалён')
    expect(screen.getByRole('status')).toHaveTextContent('Можно вернуть из корзины')
  })

  it('мутация без meta.toast ничего не показывает сама', async () => {
    const qc = client()
    setup(qc)
    await act(async () => { await new MutationObserver(qc, { mutationFn: () => Promise.resolve(1) }).mutate() })
    expect(screen.queryAllByRole('status')).toHaveLength(0)
  })
})
