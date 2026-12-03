import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { loggedIn } from '../../test/harness'
import { renderApp } from '../../test/renderApp'

const OFFICE = { modules: ['fleet'], permissions: ['fleet.view', 'fleet.update'] }
const OVERVIEW = { rules: [], in_repair: [], low_stock: [], open_requests: 0, open_repairs: 0, warranty_soon: [] }
const TIRE = { id: 4, number: 'T-100', brand: 'Michelin', model: 'X', size: '315/70R22.5', season: 'all', status: 'stock', vehicle: null, plate: '', position: '', mounted_at: null, tread_mm: '14.0', km: 0, note: '', state: 'ok' }
const WORN = { ...TIRE, id: 5, number: 'T-200', status: 'mounted', vehicle: 7, plate: '777TTT01', position: '2LO', tread_mm: '2.0', km: 61000, state: 'worn' }
const LIST = { results: [TIRE, WORN], vehicles: [{ id: 7, plate: '777TTT01', kind: 'truck' }], min_tread_mm: '3.0', max_km: 0 }

describe('Шины', () => {
  it('список показывает износ и место, обзор — шины, требующие внимания', async () => {
    loggedIn([
      ['GET', '/api/maintenance/overview/', { body: { ...OVERVIEW, tires_attention: [{ id: 5, number: 'T-200', plate: '777TTT01', position: '2LO', state: 'worn', tread_mm: '2.0', km: 61000 }] } }],
      ['GET', /^\/api\/tires\//, { body: LIST }],
    ] as never, { session: OFFICE })
    renderApp('/maintenance')
    expect(await screen.findByTestId('tire-attention')).toHaveTextContent('777TTT01 · T-200')
    await userEvent.click(screen.getByRole('tab', { name: 'Шины' }))
    const row = (await screen.findByText('T-200')).closest('tr')
    if (!row) throw new Error('нет строки')
    expect(within(row).getByText('777TTT01 · Ось 2, левое наружное')).toBeInTheDocument()
    expect(within(row).getByText('Износ')).toBeInTheDocument()
    expect(within(row).getByText('2.0 мм')).toBeInTheDocument()
  })

  it('добавление шины и установка со склада на свободное место', async () => {
    let created: { number?: string; tread_mm?: string } | undefined
    let mounted: { vehicle?: number; position?: string } | undefined
    const scheme = { vehicle: { id: 7, plate: '777TTT01', kind: 'truck' }, positions: [{ code: '1L', label: 'x', tire: null }, { code: '1R', label: 'x', tire: { ...WORN, position: '1R' } }] }
    loggedIn([
      ['GET', '/api/maintenance/overview/', { body: OVERVIEW }],
      ['POST', '/api/tires/', (call: { body?: unknown }) => { created = call.body as typeof created; return { status: 201, body: TIRE } }],
      ['GET', '/api/tires/vehicle/7/', { body: scheme }],
      ['GET', '/api/tires/4/', { body: { ...TIRE, events: [{ id: 1, kind: 'add', date: '2026-12-03', plate: '', position: '', odometer_km: null, tread_mm: '14.0', note: '' }] } }],
      ['POST', '/api/tires/4/mount/', (call: { body?: unknown }) => { mounted = call.body as typeof mounted; return { body: { ...TIRE, status: 'mounted' } } }],
      ['GET', /^\/api\/tires\//, { body: LIST }],
    ] as never, { session: OFFICE })
    renderApp('/maintenance')
    await userEvent.click(await screen.findByRole('tab', { name: 'Шины' }))
    await screen.findByText('T-100')
    await userEvent.click(screen.getByRole('button', { name: /Добавить шину/ }))
    const dialog = screen.getByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/Номер/), 'T-300')
    await userEvent.type(within(dialog).getByLabelText('Протектор, мм'), '15')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(created?.number).toBe('T-300') })
    expect(created?.tread_mm).toBe('15')

    const rowT100 = (await screen.findByText('T-100')).closest('tr')
    if (!rowT100) throw new Error('нет строки')
    await userEvent.click(within(rowT100).getByRole('button', { name: 'Открыть' }))
    expect(await screen.findByTestId('tire-event')).toHaveTextContent('Принята')
    await userEvent.click(screen.getByRole('button', { name: 'Установить' }))
    const mount = (await screen.findAllByRole('dialog')).slice(-1)[0]
    if (!mount) throw new Error('нет окна установки')
    await userEvent.selectOptions(within(mount).getByLabelText('Техника'), '7')
    await userEvent.selectOptions(await within(mount).findByLabelText('Место'), '1L')
    await userEvent.click(within(mount).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(mounted).toEqual(expect.objectContaining({ vehicle: 7, position: '1L' })) })
  })
})
