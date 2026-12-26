import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { CURRENCIES, handbookBody } from '../../test/orders'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'
import { openStatus, pickStatus } from '../../test/statusMenu'
import { TRIP_STATUSES, makeCargo, makeTrip } from '../../test/trips'

const base = (trips = [makeTrip()]): MockRoutes => [
  ['GET', /^\/api\/trips\/\?/, { body: page(trips) }],
  ['GET', '/api/trips/90/', { body: makeTrip() }],
  ['GET', '/api/handbooks/?code=trip_status', { body: handbookBody('trip_status', TRIP_STATUSES) }],
  ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Рейсы: список', () => {
  it('вкладки «В пути» и «Ждут погрузки» складывают статусы, как «Сейчас» на дашборде; ?stage= уходит в запрос', async () => {
    const m = loggedIn([
      ['GET', /^\/api\/trips\/status-counts\//, { body: { total: 4, consolidated: 0, by_status: [
        { status_id: 11, name: 'В пути', code: 'IN_PROGRESS', count: 1 },
        { status_id: 12, name: 'Выгрузка', code: 'UNLOADING', count: 2 },
        { status_id: 10, name: 'Планируется', code: 'PLANNED', count: 1 },
      ] } }],
      ['GET', /^\/api\/trips\/\?/, { body: { count: 0, next: null, previous: null, results: [] } }],
    ])
    renderApp('/trips?stage=moving')
    const tabs = await screen.findByRole('toolbar', { name: 'Рейсы по статусам' })
    const moving = within(tabs).getByRole('button', { name: /В пути\s*3/ })
    expect(moving).toHaveAttribute('aria-pressed', 'true')
    expect(within(tabs).getByRole('button', { name: /Ждут погрузки\s*1/ })).toBeInTheDocument()
    await waitFor(() => { expect(m.calls.some((c) => c.path.startsWith('/api/trips/?') && c.path.includes('stage=moving'))).toBe(true) })
  })

  it('q и order из адреса уходят в запрос списка', async () => {
    const m = loggedIn(base())
    renderApp('/trips?q=ORD-2026-00005-1&order=5&consolidated=1')
    await screen.findByRole('link', { name: 'ORD-2026-00005-1' })
    const q = new URL(m.calls.find((c) => c.path.startsWith('/api/trips/?'))!.path, 'http://x').searchParams
    expect(Object.fromEntries(q)).toMatchObject({ q: 'ORD-2026-00005-1', order: '5', only_consolidated: '1' })
  })

  it('колонки: перевозчик, машина/водитель, ссылки на заказы, цена с валютой', async () => {
    loggedIn(base())
    renderApp('/trips')
    const row = (await screen.findByRole('link', { name: 'ORD-2026-00005-1' })).closest('tr')!
    expect(within(row).getByText('ИП Быстров')).toBeInTheDocument()
    expect(within(row).getByText('123ABC02 / Иван')).toBeInTheDocument()
    expect(within(row).getByRole('link', { name: 'ORD-2026-00005' })).toHaveAttribute('href', '/orders/5')
    expect(within(row).getByText(/^100\s000,00\sKZT$/)).toBeInTheDocument()
  })

  it('статус меняется на месте: POST /status/', async () => {
    const m = loggedIn([...base(), ['POST', '/api/trips/90/status/', { body: makeTrip({ status: 22, status_name: 'В пути' }) }]])
    renderApp('/trips')
    const select = await screen.findByRole('combobox', { name: 'Статус рейса ORD-2026-00005-1' })
    await pickStatus(select, 'В пути')
    await waitFor(() => {
      expect(m.calls.find((c) => c.path === '/api/trips/90/status/')?.body).toEqual({ status: 22 })
    })
  })

  it('выход из «Завершён»: диалог причины, без причины не отправляется, с причиной POST status+reason', async () => {
    const done = makeTrip({ status: 23, status_name: 'Завершён', completed_at: '2026-11-05T10:00:00Z' })
    const m = loggedIn([
      ['POST', '/api/trips/90/status/', { body: makeTrip({ status: 22, status_name: 'В пути' }) }],
      ...base([done]),
    ])
    renderApp('/trips')
    const select = await screen.findByRole('combobox', { name: 'Статус рейса ORD-2026-00005-1' })
    await pickStatus(select, 'В пути')
    const dialog = await screen.findByRole('dialog', { name: 'Выход из статуса «Завершён»' })
    expect(m.count('POST', '/api/trips/90/status/')).toBe(0) // до ввода причины ничего не уходит
    await userEvent.click(within(dialog).getByRole('button', { name: 'Перевести' }))
    expect(await within(dialog).findByText('Укажите причину')).toBeInTheDocument()
    expect(m.count('POST', '/api/trips/90/status/')).toBe(0)
    await userEvent.type(within(dialog).getByLabelText(/^Причина/), 'Закрыт по ошибке')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Перевести' }))
    await waitFor(() => {
      expect(m.calls.find((c) => c.path === '/api/trips/90/status/')?.body).toEqual({ status: 22, reason: 'Закрыт по ошибке' })
    })
  })

  it('без trips.revert_completed опции выхода из «Завершён» отключены', async () => {
    const done = makeTrip({ status: 23, status_name: 'Завершён' })
    loggedIn(base([done]), { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'trips.revert_completed') } })
    renderApp('/trips')
    const select = await screen.findByRole('combobox', { name: 'Статус рейса ORD-2026-00005-1' })
    const list = await openStatus(select)
    expect(within(list).getByRole('option', { name: 'В пути' })).toHaveAttribute('aria-disabled', 'true')
    expect(within(list).getByRole('option', { name: 'Планируется' })).toHaveAttribute('aria-disabled', 'true')
    expect(within(list).getByRole('option', { name: 'Завершён' })).not.toHaveAttribute('aria-disabled')
    expect(within(list).getByRole('option', { name: 'В пути' })).toHaveAttribute('title', expect.stringContaining('Рейсы: выводить рейс'))
  })

  it('обычный переход из незавершённого статуса не запрашивает причину', async () => {
    const m = loggedIn([['POST', '/api/trips/90/status/', { body: makeTrip({ status: 23, status_name: 'Завершён' }) }], ...base()])
    renderApp('/trips')
    const select = await screen.findByRole('combobox', { name: 'Статус рейса ORD-2026-00005-1' })
    await pickStatus(select, 'Завершён')
    // завершение спрашивает только день: по нему рейс попадёт в прибыль месяца
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByLabelText('Причина')).not.toBeInTheDocument()
    const day = within(dialog).getByLabelText(/^Дата завершения/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Продолжить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/trips/90/status/')?.body).toEqual({ status: 23 }) })
    expect(day).not.toHaveValue('')
  })

  it('повторное завершение предлагает прежний день', async () => {
    const m = loggedIn([['POST', '/api/trips/90/status/', { body: makeTrip({ status: 23 }) }], ...base([makeTrip({ last_completed_at: '2026-11-05T10:00:00Z' })])])
    renderApp('/trips')
    await pickStatus(await screen.findByRole('combobox', { name: 'Статус рейса ORD-2026-00005-1' }), 'Завершён')
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/^Дата завершения/)).toHaveValue('05.11.2026')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Продолжить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/trips/90/status/')?.body).toEqual({ status: 23, completed_on: '2026-11-05' }) })
  })

  it('без trips.update статус - значок, не список', async () => {
    loggedIn(base(), { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'trips.update') } })
    renderApp('/trips')
    const row = (await screen.findByRole('link', { name: 'ORD-2026-00005-1' })).closest('tr')!
    expect(screen.queryByRole('combobox', { name: /Статус рейса/ })).not.toBeInTheDocument()
    expect(within(row).getByText('Планируется')).toBeInTheDocument()
  })
})

describe('Рейс: карточка', () => {
  const open = async (extra: MockRoutes = [], session = {}) => {
    const m = loggedIn([...extra, ...base()], { session })
    renderApp('/trips')
    await userEvent.click(await screen.findByRole('link', { name: 'ORD-2026-00005-1' }))
    // карточка рейса - страница: проверяем внутри основной области
    return { m, dialog: await screen.findByRole('main').then(() => document.body) }
  }

  it('PATCH несёт только изменённое поле и то, каким его видели', async () => {
    const { m, dialog } = await open([['PATCH', '/api/trips/90/', { body: makeTrip({ driver_name: 'Пётр' }) }]])
    const driver = await within(dialog).findByLabelText('Водитель')
    await userEvent.clear(driver)
    await userEvent.type(driver, 'Пётр')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'PATCH')).toBe(true) })
    const body = m.calls.find((c) => c.method === 'PATCH')!.body as Record<string, unknown>
    expect(body).toEqual({ driver_name: 'Пётр', was: { driver_name: makeTrip().driver_name } })
  })

  it('поле «К оплате перевозчику» берёт carrier_price, а не устаревший price', async () => {
    const priced = makeTrip({ carrier_price: '250000.00', price: '1.00' })
    loggedIn([['GET', '/api/trips/90/', { body: priced }], ...base([priced])])
    renderApp('/trips')
    const row = (await screen.findByRole('link', { name: 'ORD-2026-00005-1' })).closest('tr')!
    expect(within(row).getByText(/^250\s000,00\sKZT$/)).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('link', { name: 'ORD-2026-00005-1' }))
    const dialog = await screen.findByRole('main').then(() => document.body)
    expect(await within(dialog).findByLabelText('К оплате перевозчику')).toHaveValue('250000.00')
  })

  it('в карточке показано время завершения', async () => {
    const done = makeTrip({ status: 23, status_name: 'Завершён', completed_at: '2026-11-05T10:00:00Z' })
    loggedIn([['GET', '/api/trips/90/', { body: done }], ...base([done])])
    renderApp('/trips')
    await userEvent.click(await screen.findByRole('link', { name: 'ORD-2026-00005-1' }))
    const dialog = await screen.findByRole('main').then(() => document.body)
    expect(await within(dialog).findByText(/Завершён: .*2026/)).toBeInTheDocument()
  })

  it('«Изменить грузы»: пустой набор допустим (груз станет свободным), иначе POST consignment_ids', async () => {
    const found = makeCargo({ id: 40, name: 'Трубы', order: 6, order_number: 'ORD-6' })
    const { m, dialog } = await open([
      ['GET', /^\/api\/consignments\/\?/, { body: page([makeCargo(), found]) }],
      ['POST', '/api/trips/90/reassign/', { body: makeTrip() }],
    ])
    await userEvent.click(await within(dialog).findByRole('tab', { name: /Грузы/ }))
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Изменить грузы' }))
    const reassign = await screen.findByRole('dialog', { name: 'Грузы рейса ORD-2026-00005-1' })
    expect(within(reassign).getByText(/Номер рейса не изменится/)).toBeInTheDocument()
    // убрали единственный груз -> предупреждение, пустой набор отправляется
    await userEvent.click(within(reassign).getByRole('checkbox', { name: 'Станки (ORD-2026-00005)' }))
    expect(within(reassign).getByText(/рейс останется без грузов/)).toBeInTheDocument()
    await userEvent.click(within(reassign).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/trips/90/reassign/')).toBe(true) })
    expect(m.calls.find((c) => c.path === '/api/trips/90/reassign/')!.body).toEqual({ consignment_ids: [], was_ids: [31] })
  })

  it('«Изменить грузы»: вернули груз и добавили найденный - POST с обоими id', async () => {
    const found = makeCargo({ id: 40, name: 'Трубы', order: 6, order_number: 'ORD-6' })
    const { m, dialog } = await open([
      ['GET', /^\/api\/consignments\/\?/, { body: page([makeCargo(), found]) }],
      ['POST', '/api/trips/90/reassign/', { body: makeTrip() }],
    ])
    await userEvent.click(await within(dialog).findByRole('tab', { name: /Грузы/ }))
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Изменить грузы' }))
    const reassign = await screen.findByRole('dialog', { name: 'Грузы рейса ORD-2026-00005-1' })
    await userEvent.click(await within(reassign).findByRole('checkbox', { name: 'Трубы (ORD-6)' }))
    await userEvent.click(within(reassign).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/trips/90/reassign/')).toBe(true) })
    expect(m.calls.find((c) => c.path === '/api/trips/90/reassign/')!.body).toEqual({ consignment_ids: [31, 40], was_ids: [31] })
  })

  it('удаление через подтверждение: DELETE и пояснение про очередь', async () => {
    const { m, dialog } = await open([['DELETE', '/api/trips/90/', { status: 204 }]])
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Удалить рейс' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText(/грузы вернутся в очередь/)).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE' && c.path === '/api/trips/90/')).toBe(true) })
  })

  it('в режиме только чтения правка и удаление отключены', async () => {
    const { dialog } = await open([], { subscription: { status: 'readonly', plan_code: 'start', days_left: 0, grace_days_left: null, is_free_period: false } })
    expect(await within(dialog).findByRole('button', { name: 'Сохранить' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Удалить рейс' })).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('tab', { name: /Грузы/ }))
    expect(within(dialog).getByRole('button', { name: 'Изменить грузы' })).toBeDisabled()
  })
})

describe('Рейсы: следующий шаг одной кнопкой (в карточке рейса)', () => {
  it('«→ В пути» открывает ввод пробега (необязательно) и отправляет статус вместе с пробегом', async () => {
    const m = loggedIn([...base(), ['POST', '/api/trips/90/status/', { body: makeTrip({ status: 22, status_name: 'В пути' }) }]])
    renderApp('/trips/90')
    await userEvent.click(await screen.findByRole('button', { name: '→ В пути' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Пробег тягача, км'), '120500')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Продолжить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/trips/90/status/')?.body).toEqual({ status: 22, vehicle_km: 120500 }) })
  })

  it('пробег можно пропустить: уходит только статус', async () => {
    const m = loggedIn([...base(), ['POST', '/api/trips/90/status/', { body: makeTrip({ status: 22, status_name: 'В пути' }) }]])
    renderApp('/trips/90')
    await userEvent.click(await screen.findByRole('button', { name: '→ В пути' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Продолжить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/trips/90/status/')?.body).toEqual({ status: 22 }) })
  })

  it('в таблице списка рейсов только текущий статус, кнопки следующего шага нет', async () => {
    loggedIn(base())
    renderApp('/trips')
    await screen.findByRole('combobox', { name: 'Статус рейса ORD-2026-00005-1' })
    expect(screen.queryByRole('button', { name: /^→/ })).not.toBeInTheDocument()
  })

  it('на последнем шаге («Завершён») кнопки следующего шага нет', async () => {
    loggedIn(base([makeTrip({ status: 23, status_name: 'Завершён' })]))
    renderApp('/trips')
    await screen.findByRole('combobox', { name: 'Статус рейса ORD-2026-00005-1' })
    expect(screen.queryByRole('button', { name: /^→/ })).not.toBeInTheDocument()
  })
})

describe('Рейсы: техника и водитель из справочников', () => {
  const withFleet = { modules: ['logistics', 'forwarding', 'fleet', 'drivers'] }

  it('без модулей fleet/drivers - только текстовые поля', async () => {
    loggedIn(base())
    renderApp('/trips')
    await userEvent.click(await screen.findByRole('link', { name: 'ORD-2026-00005-1' }))
    const dialog = await screen.findByRole('main').then(() => document.body)
    expect(await within(dialog).findByLabelText('Госномер')).toBeInTheDocument()
    expect(within(dialog).queryByRole('combobox', { name: /Тягач/ })).not.toBeInTheDocument()
    expect(within(dialog).getByLabelText('Госномер')).toBeInTheDocument()
  })

  it('выбранный тягач и водитель скрывают текстовые поля и уходят ссылками', async () => {
    const m = loggedIn(
      [
        ['GET', /^\/api\/vehicles\//, { body: page([{ id: 3, plate: '777AAA01', make: 'Volvo', model: 'FH' }]) }],
        ['GET', /^\/api\/drivers\//, { body: page([{ id: 5, full_name: 'Сериков Ерлан' }]) }],
        ['PATCH', '/api/trips/90/', { body: makeTrip() }],
        ...base(),
      ],
      { session: withFleet },
    )
    renderApp('/trips')
    await userEvent.click(await screen.findByRole('link', { name: 'ORD-2026-00005-1' }))
    const dialog = await screen.findByRole('main').then(() => document.body)
    expect(await within(dialog).findByLabelText('Госномер')).toBeInTheDocument()
    // техника автопарка - у своей машины: сначала переключаем вид рейса
    await userEvent.click(within(dialog).getByRole('button', { name: 'Своя машина' }))
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Тягач/ }))
    await userEvent.click(await screen.findByRole('option', { name: /777AAA01/ }))
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Водитель/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Сериков Ерлан' }))
    expect(within(dialog).queryByLabelText('Госномер')).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.path === '/api/trips/90/' && c.method === 'PATCH')?.body).toMatchObject({ vehicle: 3, driver: 5, carrier: null, carrier_price: '0', own_transport: true }) })
    const body = m.calls.find((c) => c.method === 'PATCH')!.body as Record<string, unknown>
    expect(body).not.toHaveProperty('vehicle_plate')
    expect(body).not.toHaveProperty('driver_name')
  })

  it('вкладки по статусам с числами, «Грузы без рейса N» и ход рейса в строке', async () => {
    const counts = { total: 3, consolidated: 1, by_status: [{ status_id: 21, name: 'Планируется', code: 'PLANNED', count: 2 }, { status_id: 22, name: 'В пути', code: 'IN_PROGRESS', count: 1 }] }
    loggedIn([
      ...base([makeTrip({ status_code: 'IN_PROGRESS' })]),
      ['GET', /^\/api\/trips\/status-counts\//, { body: counts }],
      ['GET', /^\/api\/consignments\/\?/, { body: { count: 4, next: null, previous: null, results: [] } }],
    ])
    const { router } = renderApp('/trips')
    const user = userEvent.setup()
    const tabs = await screen.findByRole('toolbar', { name: 'Рейсы по статусам' })
    expect(within(tabs).getByRole('button', { name: 'Все 3' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(tabs).getByRole('button', { name: 'Сборные 1' }))
    await waitFor(() => { expect(router.state.location.search).toContain('consolidated=1') })
    expect(await screen.findByRole('link', { name: 'Грузы без рейса 4' })).toHaveAttribute('href', '/consignments?withoutTrip=1')
    expect(screen.getByLabelText('Этап 3 из 5')).toBeInTheDocument()
  })

})
