import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/errors'
import { emitApiWrite } from '../api/events'
import i18n from '../i18n'
import { Toaster } from './Toaster'
import { dismissToast, pushToast, TOAST_MAX, TOAST_MS, useToasts } from './toast'

const queryClient = new QueryClient()

function setup() {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <Toaster />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  )
}

function Ids() {
  return <span data-testid="count">{useToasts().length}</span>
}

const texts = () => screen.queryAllByRole('status').map((n) => n.textContent)

describe('Toaster', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    act(() => { for (let i = 1; i < 200; i++) dismissToast(i) })
    vi.useRealTimers()
  })

  it('показывает уведомление и убирает его через 5 секунд + анимацию выхода', () => {
    setup()
    act(() => { pushToast('success', 'Сохранено') })
    expect(screen.getByText('Сохранено')).toBeInTheDocument()
    expect(screen.getByTestId('toast-bar')).toHaveStyle({ '--toast-ms': `${String(TOAST_MS)}ms` })
    act(() => { vi.advanceTimersByTime(TOAST_MS - 100) })
    expect(screen.getByText('Сохранено')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(100) })
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'closed')
    act(() => { vi.advanceTimersByTime(250) })
    expect(screen.queryByText('Сохранено')).not.toBeInTheDocument()
  })

  it('наведение ставит таймер и полосу на паузу, после ухода курсора отсчёт продолжается с места остановки', () => {
    setup()
    act(() => { pushToast('info', 'Пауза') })
    act(() => { vi.advanceTimersByTime(3000) })
    const toaster = screen.getByTestId('toaster')
    fireEvent.pointerEnter(toaster)
    expect(screen.getByTestId('toast-bar')).toHaveAttribute('data-paused', 'true')
    act(() => { vi.advanceTimersByTime(60000) })
    expect(screen.getByText('Пауза')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'open')
    fireEvent.pointerLeave(toaster)
    expect(screen.getByTestId('toast-bar')).toHaveAttribute('data-paused', 'false')
    act(() => { vi.advanceTimersByTime(1900) })
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'open')
    act(() => { vi.advanceTimersByTime(100) })
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'closed')
  })

  it('пауза общая: наведение останавливает все уведомления стека', () => {
    setup()
    act(() => { pushToast('info', 'Первое') })
    act(() => { vi.advanceTimersByTime(1000) })
    act(() => { pushToast('info', 'Второе') })
    fireEvent.pointerEnter(screen.getByTestId('toaster'))
    for (const bar of screen.getAllByTestId('toast-bar')) expect(bar).toHaveAttribute('data-paused', 'true')
    act(() => { vi.advanceTimersByTime(30000) })
    expect(texts()).toHaveLength(2)
  })

  it('крестик закрывает сразу, Escape тоже', () => {
    setup()
    act(() => { pushToast('error', 'Ошибка') })
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    expect(screen.getByRole('alert')).toHaveAttribute('data-state', 'closed')
    act(() => { vi.advanceTimersByTime(250) })
    expect(screen.queryByText('Ошибка')).not.toBeInTheDocument()
    act(() => { pushToast('info', 'Эск') })
    fireEvent.keyDown(screen.getByRole('status'), { key: 'Escape' })
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'closed')
  })

  it('стек: новое сверху, смещение на высоту + 16px, максимум 5', () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(52)
    setup()
    act(() => {
      for (let i = 1; i <= TOAST_MAX + 2; i++) pushToast('success', `Т${String(i)}`)
    })
    const items = screen.getAllByRole('status')
    expect(items).toHaveLength(TOAST_MAX)
    expect(items[0]).toHaveTextContent('Т7')
    expect(items.at(-1)).toHaveTextContent('Т3')
    const top = (el: HTMLElement | undefined) => el?.style.getPropertyValue('--toast-y')
    expect(top(items[0])).toBe('0px')
    expect(top(items[1])).toBe('68px')
    spy.mockRestore()
  })

  it('описание показывается второй строкой, старый вызов pushToast(kind, text) работает', () => {
    setup()
    render(<Ids />)
    act(() => { pushToast('success', 'Клиент удалён', undefined, 'Его можно вернуть из корзины') })
    expect(screen.getByText('Его можно вернуть из корзины')).toBeInTheDocument()
    expect(screen.getByTestId('count')).toHaveTextContent('1')
  })

  it('уведомление со ссылкой живёт дольше', () => {
    setup()
    act(() => { pushToast('success', 'Рейс создан', { label: 'Открыть', to: '/trips/1' }) })
    act(() => { vi.advanceTimersByTime(TOAST_MS + 500) })
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'open')
    expect(screen.getByRole('link', { name: 'Открыть' })).toHaveAttribute('href', '/trips/1')
  })

  it('если мутация ещё обновляет списки, запасное «Удалено» не показывается рядом с уведомлением экрана', () => {
    setup()
    let release: () => void = () => undefined
    const pending = new Promise<void>((resolve) => { release = resolve })
    const mutation = queryClient.getMutationCache().build(queryClient, { mutationFn: () => pending })
    void mutation.execute(undefined)
    act(() => { emitApiWrite({ method: 'DELETE', path: '/order-documents/5/' }) })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(texts()).toHaveLength(0)
    act(() => { pushToast('success', 'Документ удалён') })
    act(() => { release() })
    act(() => { vi.advanceTimersByTime(500) })
    expect(texts()).toEqual(['Документ удалён'])
  })

  it('запасное уведомление: после удачной записи без своего тоста показывается «Создано/Изменения сохранены/Удалено»', () => {
    setup()
    act(() => { emitApiWrite({ method: 'POST', path: '/clients/' }) })
    act(() => { vi.advanceTimersByTime(300) })
    expect(screen.getByText('Создано')).toBeInTheDocument()
    act(() => { emitApiWrite({ method: 'PATCH', path: '/clients/3/' }) })
    act(() => { vi.advanceTimersByTime(300) })
    expect(screen.getByText('Изменения сохранены')).toBeInTheDocument()
    act(() => { emitApiWrite({ method: 'DELETE', path: '/clients/3/' }) })
    act(() => { vi.advanceTimersByTime(300) })
    expect(screen.getByText('Удалено')).toBeInTheDocument()
    act(() => { emitApiWrite({ method: 'POST', path: '/trips/3/status/' }) })
    act(() => { vi.advanceTimersByTime(300) })
    expect(screen.getByText('Выполнено')).toBeInTheDocument()
  })

  it('запасное уведомление не дублирует своё, молчит для сообщений и ошибок проверки полей', () => {
    setup()
    act(() => { emitApiWrite({ method: 'PATCH', path: '/clients/3/' }) })
    act(() => { pushToast('success', 'Клиент сохранён') })
    act(() => { vi.advanceTimersByTime(300) })
    expect(texts()).toEqual(['Клиент сохранён'])
    act(() => { emitApiWrite({ method: 'POST', path: '/messenger/conversations/1/messages/' }) })
    act(() => { emitApiWrite({ method: 'POST', path: '/gps/refresh/' }) }) // фоновое автообновление позиций
    act(() => { emitApiWrite({ method: 'POST', path: '/clients/', error: new ApiError(400, 'validation_error', 'x') }) })
    act(() => { vi.advanceTimersByTime(300) })
    expect(texts()).toEqual(['Клиент сохранён'])
    act(() => { emitApiWrite({ method: 'POST', path: '/clients/', error: new ApiError(500, 'http_500', '') }) })
    act(() => { vi.advanceTimersByTime(300) })
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })
})
