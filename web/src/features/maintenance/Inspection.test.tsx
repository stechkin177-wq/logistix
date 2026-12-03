import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const DRIVER = { modules: ['logistics', 'drivers', 'driver_app', 'fleet'], permissions: ['driver.use'] }
const OFFICE = { modules: ['fleet'], permissions: ['fleet.view', 'fleet.update'] }
const FORM = {
  vehicle: { id: 5, plate: '222BBB01', kind: 'truck' }, vehicles: [{ id: 5, plate: '222BBB01', kind: 'truck' }],
  items: [{ id: 1, title: 'Тормоза', is_critical: true }, { id: 2, title: 'Аптечка', is_critical: false }],
  last: null, blocking: ['Свет'], block_enabled: true,
}

const item = (i: number) => { const el = screen.getAllByTestId('inspection-item')[i]; if (!el) throw new Error('нет пункта'); return el }

describe('Осмотр техники', () => {
  it('водитель: неисправность требует описания, результат уходит одним запросом', async () => {
    let body: { results?: unknown; kind?: string; client_id?: string } | undefined
    loggedIn([
      ['GET', /^\/api\/driver\/inspection\/\?/, { body: FORM }],
      ['POST', '/api/driver/inspection/', (call: { body?: unknown }) => { body = call.body as typeof body; return { status: 201, body: { id: 1, defects: 1 } } }],
    ] as never, { session: DRIVER })
    renderApp('/driver/trips/3/inspection')
    expect(await screen.findByText(/Выезд запрещён до ремонта: Свет/)).toBeInTheDocument()
    const send = screen.getByRole('button', { name: 'Отправить осмотр' })
    expect(send).toBeDisabled()
    const brakes = item(0)
    const kit = item(1)
    await userEvent.click(within(brakes).getByRole('button', { name: 'Неисправность' }))
    await userEvent.click(within(kit).getByRole('button', { name: 'Норма' }))
    expect(screen.getByRole('button', { name: /Отправить осмотр/ })).toBeDisabled() // нет описания
    await userEvent.type(within(brakes).getByLabelText(/Что не так/), 'Педаль проваливается')
    await userEvent.click(screen.getByRole('button', { name: 'Отправить осмотр: неисправностей 1' }))
    await waitFor(() => { expect(body?.results).toEqual([{ item: 1, ok: false, comment: 'Педаль проваливается' }, { item: 2, ok: true, comment: '' }]) })
    expect(body?.kind).toBe('pre')
    expect(body?.client_id).toBeTruthy()
    expect(await screen.findByText(/Заявок на ремонт создано: 1/)).toBeInTheDocument()
  })

  it('офис: журнал осмотров открывает результаты, чек-лист сохраняется с блокировкой', async () => {
    let saved: { items?: { title: string }[]; block_on_critical?: boolean } | undefined
    const row = { id: 9, vehicle: 5, plate: '222BBB01', kind: 'pre', status: 'defects', driver_name: 'Иван', trip_number: 'TR-3', odometer_km: 1000, created_at: '2026-12-03T08:00:00Z', note: '', defects: 1, critical: true }
    const checklist = { items: [{ id: 1, title: 'Тормоза', vehicle_kind: '', is_critical: true, is_active: true }], block_on_critical: false, vehicle_kinds: [{ code: 'truck', name: 'Грузовик' }] }
    loggedIn([
      ['GET', '/api/maintenance/overview/', { body: { rules: [], in_repair: [], low_stock: [], open_requests: 0, open_repairs: 0, warranty_soon: [] } }],
      ['GET', /^\/api\/inspections\/\?|^\/api\/inspections\/$/, { body: { results: [row] } }],
      ['GET', '/api/inspections/9/', { body: { ...row, results: [{ id: 1, title: 'Тормоза', is_critical: true, ok: false, comment: 'Педаль проваливается', repair: 4, repair_status: 'planned' }] } }],
      ['GET', /^\/api\/fleet\/photos\/\?inspection=9/, { body: { results: [{ id: 3, name: 'a.jpg', size: 10, content_type: 'image/jpeg', created_at: '2026-12-03T08:00:00Z', inspection: 9, repair: null }] } }],
      ['GET', '/api/inspections/checklist/', { body: checklist }],
      ['PUT', '/api/inspections/checklist/', (call: { body?: unknown }) => { saved = call.body as typeof saved; return { body: { ...checklist, block_on_critical: true } } }],
    ] as never, { session: OFFICE })
    renderApp('/maintenance')
    await userEvent.click(await screen.findByRole('tab', { name: 'Осмотры' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Открыть' }))
    const result = await screen.findByTestId('inspection-result')
    expect(within(result).getByText('Педаль проваливается')).toBeInTheDocument()
    expect(within(result).getByText('Критично')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Фото 1' })).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Закрыть' }).slice(-1)[0] ?? screen.getByRole('dialog'))
    await userEvent.click(screen.getByRole('tab', { name: 'Чек-лист осмотра' }))
    await userEvent.click(await screen.findByLabelText('Запрещать выезд при открытой критичной неисправности'))
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(saved?.block_on_critical).toBe(true) })
    expect(saved?.items?.[0]?.title).toBe('Тормоза')
    expect(await screen.findByText('Чек-лист сохранён')).toBeInTheDocument()
  })

  it('водитель: после отправки осмотра можно приложить фото', async () => {
    let uploaded: FormData | undefined
    loggedIn([
      ['GET', /^\/api\/driver\/inspection\/\?/, { body: { ...FORM, blocking: [] } }],
      ['POST', '/api/driver/inspection/', { status: 201, body: { id: 7, defects: 0 } }],
      ['POST', '/api/driver/inspection/photos/', (call: { body?: unknown }) => { uploaded = call.body as FormData; return { status: 201, body: { id: 1 } } }],
    ] as never, { session: DRIVER })
    renderApp('/driver/trips/3/inspection')
    await screen.findAllByTestId('inspection-item')
    for (const el of screen.getAllByTestId('inspection-item')) await userEvent.click(within(el).getByRole('button', { name: 'Норма' }))
    await userEvent.click(screen.getByRole('button', { name: 'Отправить осмотр' }))
    await userEvent.upload(await screen.findByTestId('photo-file'), new File(['x'], 'p.jpg', { type: 'image/jpeg' }))
    expect(await screen.findByText('Фото добавлено: 1')).toBeInTheDocument()
    expect(uploaded?.get('inspection')).toBe('7')
  })
})
